'use strict';
const mysql=require('mysql2/promise');
let pool;
function getPool(){
 if(!pool){
  for(const key of ['DB_HOST','DB_NAME','DB_USER','DB_PASSWORD'])if(!process.env[key])throw new Error(key+' is required');
  pool=mysql.createPool({
   host:process.env.DB_HOST,port:Number(process.env.DB_PORT||3306),database:process.env.DB_NAME,user:process.env.DB_USER,password:process.env.DB_PASSWORD,
   waitForConnections:true,connectionLimit:10,queueLimit:0,connectTimeout:10000,charset:'utf8mb4',timezone:'Z',supportBigNumbers:true,bigNumberStrings:false,decimalNumbers:true,
   allowPublicKeyRetrieval:process.env.DB_ALLOW_PUBLIC_KEY_RETRIEVAL==='true'
  });
 }
 return {
  query:async(sql,params=[])=>{const [result]=await pool.query(sql.replace(/\$[0-9]+/g,'?'),params);if(Array.isArray(result))return{rows:result,rowCount:result.length};return{rows:[],rowCount:result.affectedRows||0,insertId:result.insertId};},
  connect:async()=>{const c=await pool.getConnection();return{query:async(sql,params=[])=>{const [result]=await c.query(sql.replace(/\$[0-9]+/g,'?'),params);if(Array.isArray(result))return{rows:result,rowCount:result.length};return{rows:[],rowCount:result.affectedRows||0,insertId:result.insertId};},release:()=>c.release()};}
 };
}
async function closePool(){if(pool){const p=pool;pool=undefined;await p.end();}}
module.exports={getPool,closePool};
