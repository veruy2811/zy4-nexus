'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),crypto=require('node:crypto');
const {getPool,closePool}=require('../src/db'),{migrate}=require('../src/migrate');
test('MySQL 8.4 migrations, parameter binding, foreign keys and port uniqueness',{skip:process.env.RUN_DB_TESTS!=='1'},async()=>{
 let userId,nodeId;
 try{
  await migrate();await migrate();const pool=getPool(),version=await pool.query('SELECT VERSION() AS version');assert.match(version.rows[0].version,/^8\.4\./);
  userId=crypto.randomUUID();nodeId=crypto.randomUUID();const serverId=crypto.randomUUID(),email='mysql-'+crypto.randomUUID()+'@example.test';
  await pool.query("INSERT INTO users(id,email,display_name,password_hash,role) VALUES($1,$2,'Integration Test','not-a-real-hash','user')",[userId,email]);
  await pool.query("INSERT INTO nodes(id,name,fqdn,token_hash,created_by) VALUES($1,'CI Node',$2,$3,$4)",[nodeId,'https://'+crypto.randomUUID()+'.example.test/','a'.repeat(64),userId]);
  await pool.query("INSERT INTO servers(id,owner_id,node_id,identifier,name,image,memory_mb,cpu_limit,volume_name) VALUES($1,$2,$3,$4,'CI Server','alpine:latest',512,1,'zy4-data-ci')",[serverId,userId,nodeId,'zy4-'+crypto.randomBytes(6).toString('hex')]);
  await pool.query("INSERT INTO server_allocations(server_id,node_id,host_port,container_port,protocol) VALUES($1,$2,32145,25565,'tcp')",[serverId,nodeId]);
  await assert.rejects(pool.query("INSERT INTO server_allocations(server_id,node_id,host_port,container_port,protocol) VALUES($1,$2,32145,25566,'tcp')",[serverId,nodeId]),e=>e.code==='ER_DUP_ENTRY');
  assert.equal((await pool.query('SELECT id,email FROM users WHERE id=$1',[userId])).rows[0].email,email);
 }finally{
  if(userId){try{await getPool().query('DELETE FROM users WHERE id=$1',[userId]);}catch{}}
  if(nodeId){try{await getPool().query('DELETE FROM nodes WHERE id=$1',[nodeId]);}catch{}}
  await closePool();
 }
});
