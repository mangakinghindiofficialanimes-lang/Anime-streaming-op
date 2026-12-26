// Offline restore helper. Stop the app before running this command.
// Usage: BACKUP_ENCRYPTION_KEY="..." node restore-backup.js ./downloaded-backup.kwb ./data/kryzowatch.db
const fs=require("fs"); const path=require("path"); const crypto=require("crypto");
const [,,input,output]=process.argv;
if(!input||!output){console.error("Usage: node restore-backup.js <encrypted-backup-file> <destination-db>");process.exit(2);}
const keyText=process.env.BACKUP_ENCRYPTION_KEY||""; const key=Buffer.from(keyText,"base64");
if(key.length!==32){console.error("BACKUP_ENCRYPTION_KEY must decode to exactly 32 bytes.");process.exit(2);}
const data=fs.readFileSync(input); const magic=Buffer.from("KRYZOWATCH1");
if(data.length<magic.length+28||!data.subarray(0,magic.length).equals(magic)){console.error("Not a Kryzowatch encrypted backup.");process.exit(2);}
const nonce=data.subarray(magic.length,magic.length+12), tag=data.subarray(magic.length+12,magic.length+28), ciphertext=data.subarray(magic.length+28);
try{const decipher=crypto.createDecipheriv("aes-256-gcm",key,nonce);decipher.setAuthTag(tag);const plain=Buffer.concat([decipher.update(ciphertext),decipher.final()]);fs.mkdirSync(path.dirname(path.resolve(output)),{recursive:true});const temp=output+".restore-"+Date.now();fs.writeFileSync(temp,plain,{mode:0o600,flag:"wx"});const Database=require("better-sqlite3");const check=new Database(temp,{readonly:true,fileMustExist:true});check.pragma("integrity_check");const result=check.pragma("integrity_check",{simple:true});check.close();if(result!=="ok")throw Error("SQLite integrity check failed");if(fs.existsSync(output))fs.copyFileSync(output,output+".pre-restore-"+Date.now());fs.renameSync(temp,output);console.log("Backup restored. Restart Kryzowatch.");}catch(e){console.error("Restore failed:",e.message);process.exit(1);}