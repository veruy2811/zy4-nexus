'use strict';
const fs=require('node:fs'),path=require('node:path');
const {getPool}=require('./db');
async function migrate(){
 const client=await getPool().connect();let acquired=false;
 try{
  const lock=await client.query("SELECT GET_LOCK('zy4_nexus_schema_migrations',30) AS acquired");
  acquired=Number(lock.rows[0]?.acquired)===1;
  if(!acquired)throw new Error('Could not acquire database migration lock');
  await client.query(`CREATE TABLE IF NOT EXISTS schema_migrations(version VARCHAR(190) PRIMARY KEY,applied_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci`);
  const dir=path.join(__dirname,'..','migrations'),files=fs.readdirSync(dir).filter(f=>f.endsWith('.sql')).sort();
  for(const file of files){const done=await client.query('SELECT 1 FROM schema_migrations WHERE version=$1',[file]);if(done.rowCount)continue;const sql=fs.readFileSync(path.join(dir,file),'utf8');for(const statement of sql.split(';').map(s=>s.trim()).filter(Boolean))await client.query(statement);await client.query('INSERT INTO schema_migrations(version) VALUES($1)',[file]);console.log('Applied MySQL migration',file);}
 }finally{try{if(acquired)await client.query("SELECT RELEASE_LOCK('zy4_nexus_schema_migrations')");}finally{client.release();}}
}
module.exports={migrate};
