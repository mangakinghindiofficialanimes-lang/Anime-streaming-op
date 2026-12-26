require("dotenv").config();
const express = require("express");
const helmet = require("helmet");
const cors = require("cors");
const rateLimit = require("express-rate-limit");
const bcrypt = require("bcryptjs");
const jwt = require("jsonwebtoken");
const crypto = require("crypto");
const fs = require("fs");
const path = require("path");
const Database = require("better-sqlite3");
const { startTelegramBackup } = require("./telegram-backup");
const registerFeatures = require("./features");

const app = express();
const PORT = Number(process.env.PORT || 3000);
const JWT_SECRET = process.env.JWT_SECRET;
const PLAYBACK_SECRET = process.env.PLAYBACK_SECRET;
if (!JWT_SECRET || !PLAYBACK_SECRET) throw new Error("Set JWT_SECRET and PLAYBACK_SECRET in .env");

const dbFile = path.resolve(process.env.DATABASE_FILE || "./data/kryzowatch.db");
fs.mkdirSync(path.dirname(dbFile), { recursive: true });
const db = new Database(dbFile);
db.pragma("journal_mode = WAL");
db.exec(`
CREATE TABLE IF NOT EXISTS users (id INTEGER PRIMARY KEY, email TEXT UNIQUE NOT NULL, password_hash TEXT NOT NULL, role TEXT NOT NULL DEFAULT 'user', created_at TEXT DEFAULT CURRENT_TIMESTAMP);
CREATE TABLE IF NOT EXISTS anime (id INTEGER PRIMARY KEY, title TEXT NOT NULL, synopsis TEXT DEFAULT '', poster_url TEXT DEFAULT '', banner_url TEXT DEFAULT '', genres TEXT DEFAULT '[]', status TEXT DEFAULT 'Ongoing', year INTEGER, created_at TEXT DEFAULT CURRENT_TIMESTAMP);
CREATE TABLE IF NOT EXISTS episodes (id INTEGER PRIMARY KEY, anime_id INTEGER NOT NULL REFERENCES anime(id) ON DELETE CASCADE, number INTEGER NOT NULL, title TEXT DEFAULT '', playback_url TEXT NOT NULL, created_at TEXT DEFAULT CURRENT_TIMESTAMP);
CREATE TABLE IF NOT EXISTS watchlist (user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE, anime_id INTEGER NOT NULL REFERENCES anime(id) ON DELETE CASCADE, created_at TEXT DEFAULT CURRENT_TIMESTAMP, PRIMARY KEY(user_id, anime_id));
CREATE TABLE IF NOT EXISTS audit (id INTEGER PRIMARY KEY, actor_id INTEGER, event TEXT NOT NULL, detail TEXT DEFAULT '', created_at TEXT DEFAULT CURRENT_TIMESTAMP);
`);
db.pragma("foreign_keys = ON");
db.exec("CREATE TABLE IF NOT EXISTS sessions (id TEXT PRIMARY KEY, user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE, created_at TEXT DEFAULT CURRENT_TIMESTAMP, expires_at TEXT NOT NULL, revoked INTEGER NOT NULL DEFAULT 0);");

const adminEmail = String(process.env.ADMIN_EMAIL || "").toLowerCase().trim();
const adminPassword = process.env.ADMIN_PASSWORD || "";
if (adminEmail && adminPassword && !db.prepare("SELECT id FROM users WHERE email=?").get(adminEmail)) {
  db.prepare("INSERT INTO users(email,password_hash,role) VALUES(?,?,?)").run(adminEmail, bcrypt.hashSync(adminPassword, 12), "admin");
}
const log = (actor, event, detail="") => db.prepare("INSERT INTO audit(actor_id,event,detail) VALUES(?,?,?)").run(actor || null, event, String(detail).slice(0,500));
const safeUser = u => ({id:u.id,email:u.email,role:u.role});
const sign = u => { const sid=crypto.randomUUID(), expiry=new Date(Date.now()+43200000).toISOString(); db.prepare("INSERT INTO sessions(id,user_id,expires_at) VALUES(?,?,?)").run(sid,u.id,expiry); return jwt.sign({sub:u.id,role:u.role,sid}, JWT_SECRET, {expiresIn:"12h",issuer:"kryzowatch"}); };
const auth = (req,res,next) => {
  const token = (req.headers.authorization || "").replace(/^Bearer\s+/i,"");
  try { const p=jwt.verify(token,JWT_SECRET,{issuer:"kryzowatch"}); const active=db.prepare("SELECT id FROM sessions WHERE id=? AND user_id=? AND revoked=0 AND expires_at>CURRENT_TIMESTAMP").get(p.sid,p.sub); if(!active)return res.status(401).json({error:"Session expired or revoked"}); req.user=db.prepare("SELECT id,email,role FROM users WHERE id=?").get(p.sub); if(!req.user) return res.status(401).json({error:"Account not found"}); next(); }
  catch { return res.status(401).json({error:"Please sign in"}); }
};
const admin = (req,res,next) => req.user?.role === "admin" ? next() : res.status(403).json({error:"Admin access required"});
app.disable("x-powered-by");
app.use(helmet({crossOriginResourcePolicy:{policy:"cross-origin"},contentSecurityPolicy:{directives:{"default-src":["'self'"],"script-src":["'self'"],"style-src":["'self'","'unsafe-inline'"],"img-src":["'self'","data:","https:"],"media-src":["'self'","https:"],"connect-src":["'self'"],"object-src":["'none'"],"frame-ancestors":["'none'"]}}}));
const origins=(process.env.CORS_ORIGIN||"http://localhost:3000").split(",").map(x=>x.trim());
app.use(cors({origin:(origin,cb)=>!origin||origins.includes("*")||origins.includes(origin)?cb(null,true):cb(new Error("Origin not allowed"))}));
app.use(express.json({limit:"100kb"}));
app.use("/api",rateLimit({windowMs:15*60*1000,limit:300,standardHeaders:true,legacyHeaders:false}));
app.use("/api/auth",rateLimit({windowMs:15*60*1000,limit:20,standardHeaders:true,legacyHeaders:false}));
app.use(express.static(path.join(__dirname,"public"),{etag:true, maxAge:process.env.NODE_ENV==="production"?"1h":0}));

const parseAnime = a => ({...a,genres:JSON.parse(a.genres||"[]")});
app.get("/api/health",(req,res)=>res.json({ok:true,service:"Kryzowatch"}));
app.get("/api/anime",(req,res)=>{
  const q=String(req.query.q||"").slice(0,100), genre=String(req.query.genre||"").slice(0,40);
  const rows=db.prepare("SELECT * FROM anime WHERE title LIKE ? ORDER BY created_at DESC").all("%"+q+"%").map(parseAnime);
  res.json(rows.filter(a=>!genre||a.genres.includes(genre)));
});
app.get("/api/anime/:id",(req,res)=>{
  const a=db.prepare("SELECT * FROM anime WHERE id=?").get(Number(req.params.id));
  if(!a)return res.status(404).json({error:"Anime not found"});
  res.json({...parseAnime(a),episodes:db.prepare("SELECT id,number,title FROM episodes WHERE anime_id=? ORDER BY number").all(a.id)});
});
app.post("/api/auth/register",async(req,res)=>{
  const email=String(req.body.email||"").toLowerCase().trim(), password=String(req.body.password||"");
  if(!/^\S+@\S+\.\S+$/.test(email)||password.length<10||password.length>100)return res.status(400).json({error:"Use a valid email and a password of 10–100 characters"});
  try{const info=db.prepare("INSERT INTO users(email,password_hash) VALUES(?,?)").run(email,await bcrypt.hash(password,12));const u=db.prepare("SELECT id,email,role FROM users WHERE id=?").get(info.lastInsertRowid);log(u.id,"register");res.status(201).json({token:sign(u),user:safeUser(u)});}
  catch{return res.status(409).json({error:"Email already registered"});}
});
app.post("/api/auth/login",async(req,res)=>{
  const email=String(req.body.email||"").toLowerCase().trim(), password=String(req.body.password||"");
  const u=db.prepare("SELECT * FROM users WHERE email=?").get(email);
  if(!u||!await bcrypt.compare(password,u.password_hash))return res.status(401).json({error:"Invalid email or password"});
  log(u.id,"login");res.json({token:sign(u),user:safeUser(u)});
});
app.get("/api/me",auth,(req,res)=>res.json({user:safeUser(req.user)}));
app.get("/api/me/watchlist",auth,(req,res)=>res.json(db.prepare("SELECT a.* FROM anime a JOIN watchlist w ON w.anime_id=a.id WHERE w.user_id=? ORDER BY w.created_at DESC").all(req.user.id).map(parseAnime)));
app.post("/api/me/watchlist",auth,(req,res)=>{
  const id=Number(req.body.animeId);if(!db.prepare("SELECT id FROM anime WHERE id=?").get(id))return res.status(404).json({error:"Anime not found"});
  db.prepare("INSERT OR IGNORE INTO watchlist(user_id,anime_id) VALUES(?,?)").run(req.user.id,id);res.status(201).json({ok:true});
});
app.delete("/api/me/watchlist/:id",auth,(req,res)=>{db.prepare("DELETE FROM watchlist WHERE user_id=? AND anime_id=?").run(req.user.id,Number(req.params.id));res.json({ok:true});});

app.post("/api/playback/ticket",auth,(req,res)=>{
  const episodeId=Number(req.body.episodeId), ep=db.prepare("SELECT id,anime_id FROM episodes WHERE id=?").get(episodeId);
  if(!ep)return res.status(404).json({error:"Episode not found"});
  const payload={uid:req.user.id,eid:ep.id,nonce:crypto.randomBytes(12).toString("hex")};
  const ticket=jwt.sign(payload,PLAYBACK_SECRET,{expiresIn:"90s",issuer:"kryzowatch-playback"});
  log(req.user.id,"playback_ticket",String(ep.id));
  res.json({url:"/api/playback/"+ticket,expiresIn:90});
});
app.get("/api/playback/:ticket",(req,res)=>{
  try{
    const p=jwt.verify(req.params.ticket,PLAYBACK_SECRET,{issuer:"kryzowatch-playback"});
    const ep=db.prepare("SELECT playback_url FROM episodes WHERE id=?").get(p.eid);
    if(!ep)return res.status(404).send("Episode unavailable");
    res.set("Cache-Control","no-store, private").redirect(302,ep.playback_url);
  }catch{return res.status(401).send("Playback ticket expired or invalid");}
});

app.get("/api/admin/overview",auth,admin,(req,res)=>{
  res.json({users:db.prepare("SELECT COUNT(*) n FROM users").get().n,anime:db.prepare("SELECT COUNT(*) n FROM anime").get().n,episodes:db.prepare("SELECT COUNT(*) n FROM episodes").get().n,activity:db.prepare("SELECT event,detail,created_at FROM audit ORDER BY id DESC LIMIT 30").all()});
});
app.get("/api/admin/anime",auth,admin,(req,res)=>res.json(db.prepare("SELECT * FROM anime ORDER BY id DESC").all().map(parseAnime)));
app.post("/api/admin/anime",auth,admin,(req,res)=>{
  const b=req.body||{};if(!String(b.title||"").trim())return res.status(400).json({error:"Title is required"});
  const info=db.prepare("INSERT INTO anime(title,synopsis,poster_url,banner_url,genres,status,year) VALUES(?,?,?,?,?,?,?)").run(String(b.title).slice(0,160),String(b.synopsis||"").slice(0,3000),String(b.posterUrl||""),String(b.bannerUrl||""),JSON.stringify(Array.isArray(b.genres)?b.genres.slice(0,12):[]),String(b.status||"Ongoing").slice(0,30),Number(b.year)||null);
  log(req.user.id,"anime_create",String(info.lastInsertRowid));res.status(201).json({id:info.lastInsertRowid});
});
app.put("/api/admin/anime/:id",auth,admin,(req,res)=>{
  const b=req.body||{},id=Number(req.params.id);const old=db.prepare("SELECT * FROM anime WHERE id=?").get(id);if(!old)return res.status(404).json({error:"Not found"});
  db.prepare("UPDATE anime SET title=?,synopsis=?,poster_url=?,banner_url=?,genres=?,status=?,year=? WHERE id=?").run(String(b.title??old.title),String(b.synopsis??old.synopsis),String(b.posterUrl??old.poster_url),String(b.bannerUrl??old.banner_url),JSON.stringify(Array.isArray(b.genres)?b.genres:JSON.parse(old.genres)),String(b.status??old.status),Number(b.year??old.year)||null,id);
  log(req.user.id,"anime_update",String(id));res.json({ok:true});
});
app.delete("/api/admin/anime/:id",auth,admin,(req,res)=>{db.prepare("DELETE FROM anime WHERE id=?").run(Number(req.params.id));log(req.user.id,"anime_delete",req.params.id);res.json({ok:true});});
app.post("/api/admin/episodes",auth,admin,(req,res)=>{
  const b=req.body||{},url=String(b.playbackUrl||"");
  if(!db.prepare("SELECT id FROM anime WHERE id=?").get(Number(b.animeId)))return res.status(404).json({error:"Anime not found"});
  try{const u=new URL(url);if(u.protocol!=="https:")throw Error();}catch{return res.status(400).json({error:"Playback URL must be a valid HTTPS URL"});}
  const info=db.prepare("INSERT INTO episodes(anime_id,number,title,playback_url) VALUES(?,?,?,?)").run(Number(b.animeId),Math.max(1,Number(b.number)||1),String(b.title||"").slice(0,160),url);
  log(req.user.id,"episode_create",String(info.lastInsertRowid));res.status(201).json({id:info.lastInsertRowid});
});
app.delete("/api/admin/episodes/:id",auth,admin,(req,res)=>{db.prepare("DELETE FROM episodes WHERE id=?").run(Number(req.params.id));log(req.user.id,"episode_delete",req.params.id);res.json({ok:true});});
app.get("/api/admin/users",auth,admin,(req,res)=>res.json(db.prepare("SELECT id,email,role,created_at FROM users ORDER BY id DESC LIMIT 200").all()));
registerFeatures(app,db,auth,admin,log);
app.use((err,req,res,next)=>{if(res.headersSent)return next(err);res.status(400).json({error:"Request rejected"});});
app.listen(PORT,()=>console.log("Kryzowatch listening on port "+PORT));
startTelegramBackup(db);
