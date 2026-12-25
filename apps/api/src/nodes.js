'use strict';
const crypto=require('node:crypto');
const {getPool}=require('./db');
const UUID_RE=/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const NAME_RE=/^[a-zA-Z0-9][a-zA-Z0-9 _.-]{1,63}$/;
function tokenHash(t){return crypto.createHash('sha256').update(t).digest('hex');}
function makeToken(){return crypto.randomBytes(48).toString('base64url');}
function encryptionKey(){const raw=process.env.NODE_TOKEN_ENCRYPTION_KEY||'';if(!/^[a-f0-9]{64}$/i.test(raw))throw new Error('NODE_TOKEN_ENCRYPTION_KEY must be 64 hexadecimal characters');return Buffer.from(raw,'hex');}
function encryptToken(t){const iv=crypto.randomBytes(12),c=crypto.createCipheriv('aes-256-gcm',encryptionKey(),iv),encrypted=Buffer.concat([c.update(t,'utf8'),c.final()]);return Buffer.concat([iv,c.getAuthTag(),encrypted]).toString('base64');}
function decryptToken(v){const raw=Buffer.from(v,'base64');if(raw.length<29)throw new Error('Stored node token ciphertext is invalid');const d=crypto.createDecipheriv('aes-256-gcm',encryptionKey(),raw.subarray(0,12));d.setAuthTag(raw.subarray(12,28));return Buffer.concat([d.update(raw.subarray(28)),d.final()]).toString('utf8');}
function validNodeUrl(v){if(typeof v!=='string'||v.length>255)return false;try{const u=new URL(v);return u.protocol==='https:'&&!u.username&&!u.password&&!u.search&&!u.hash&&u.pathname==='/';}catch{return false;}}
function publicNode(r){return{id:r.id,name:r.name,fqdn:r.fqdn,status:r.status,daemonVersion:r.daemon_version,dockerVersion:r.docker_version,cpuCores:r.cpu_cores,memoryTotalMb:r.memory_total_mb===null?null:Number(r.memory_total_mb),memoryFreeMb:r.memory_free_mb===null?null:Number(r.memory_free_mb),containersCount:r.containers_count,lastSeenAt:r.last_seen_at,createdAt:r.created_at};}
async function heartbeat(req,res,h){
 const m=/^Bearer ([A-Za-z0-9_-]{64})$/.exec(req.headers.authorization||'');if(!m){h.send(res,401,{error:{code:'NODE_UNAUTHORIZED',message:'Valid node token required.'}});return true;}
 const b=await h.readJson(req),allowed=['nodeId','daemonVersion','dockerVersion','cpuCores','memoryTotalMb','memoryFreeMb','containersCount'];
 if(Object.keys(b).some(k=>!allowed.includes(k))||!UUID_RE.test(b.nodeId||'')||typeof b.daemonVersion!=='string'||b.daemonVersion.length>64||typeof b.dockerVersion!=='string'||b.dockerVersion.length>64||!Number.isInteger(b.cpuCores)||b.cpuCores<1||b.cpuCores>4096||!Number.isSafeInteger(b.memoryTotalMb)||b.memoryTotalMb<256||!Number.isSafeInteger(b.memoryFreeMb)||b.memoryFreeMb<0||b.memoryFreeMb>b.memoryTotalMb||!Number.isInteger(b.containersCount)||b.containersCount<0||b.containersCount>100000){h.send(res,400,{error:{code:'VALIDATION_ERROR',message:'Invalid node heartbeat payload.'}});return true;}
 const r=await getPool().query("SELECT id,token_hash FROM nodes WHERE id=$1 AND status<>'disabled'",[b.nodeId]),node=r.rows[0],hash=Buffer.from(tokenHash(m[1]),'hex');
 if(!node||!crypto.timingSafeEqual(hash,Buffer.from(node.token_hash,'hex'))){h.send(res,401,{error:{code:'NODE_UNAUTHORIZED',message:'Node token is invalid or revoked.'}});return true;}
 await getPool().query("UPDATE nodes SET status='online',daemon_version=$1,docker_version=$2,cpu_cores=$3,memory_total_mb=$4,memory_free_mb=$5,containers_count=$6,last_seen_at=NOW(),updated_at=NOW() WHERE id=$7 AND token_hash=$8 AND status<>'disabled'",[b.daemonVersion,b.dockerVersion,b.cpuCores,b.memoryTotalMb,b.memoryFreeMb,b.containersCount,b.nodeId,tokenHash(m[1])]);
 const updated=await getPool().query('SELECT id,status,last_seen_at FROM nodes WHERE id=$1',[b.nodeId]);if(!updated.rowCount){h.send(res,401,{error:{code:'NODE_UNAUTHORIZED',message:'Node token was revoked.'}});return true;}
 h.send(res,200,{data:{nodeId:updated.rows[0].id,status:updated.rows[0].status,lastSeenAt:updated.rows[0].last_seen_at}});return true;
}
async function handleAdminNodeRoute(req,res,url,admin,h){
 if(req.method==='GET'&&url.pathname==='/api/v1/admin/nodes'){const r=await getPool().query('SELECT * FROM nodes ORDER BY created_at DESC LIMIT 200');h.send(res,200,{data:{nodes:r.rows.map(publicNode)}});return true;}
 if(req.method==='POST'&&url.pathname==='/api/v1/admin/nodes'){
  const b=await h.readJson(req),name=typeof b.name==='string'?b.name.trim():'',fqdn=typeof b.fqdn==='string'?b.fqdn.trim().toLowerCase():'';
  if(Object.keys(b).some(k=>!['name','fqdn'].includes(k))||!NAME_RE.test(name)||!validNodeUrl(fqdn)){h.send(res,400,{error:{code:'VALIDATION_ERROR',message:'Name and HTTPS node URL are required.'}});return true;}
  const id=crypto.randomUUID(),token=makeToken(),c=await getPool().connect();let row;
  try{await c.query('BEGIN');await c.query('INSERT INTO nodes(id,name,fqdn,token_hash,token_ciphertext,created_by) VALUES($1,$2,$3,$4,$5,$6)',[id,name,fqdn,tokenHash(token),encryptToken(token),admin.id]);await c.query("INSERT INTO audit_logs(actor_user_id,action,target_type,target_id,metadata) VALUES($1,'admin.node_created','node',$2,$3)",[admin.id,id,JSON.stringify({name,fqdn})]);await c.query('COMMIT');row=(await c.query('SELECT * FROM nodes WHERE id=$1',[id])).rows[0];}
  catch(e){await c.query('ROLLBACK');if(e.code==='ER_DUP_ENTRY'){h.send(res,409,{error:{code:'NODE_EXISTS',message:'A node with this URL already exists.'}});return true;}throw e;}finally{c.release();}
  h.send(res,201,{data:{node:publicNode(row),token,tokenWarning:'This token is shown once. Store it securely in the node daemon environment.'}});return true;
 }
 const rotate=/^\/api\/v1\/admin\/nodes\/([0-9a-f-]{36})\/rotate-token$/.exec(url.pathname);
 if(req.method==='POST'&&rotate){
  const id=rotate[1];if(!UUID_RE.test(id)){h.send(res,400,{error:{code:'VALIDATION_ERROR',message:'Invalid node ID.'}});return true;}
  const token=makeToken(),c=await getPool().connect();let row;
  try{await c.query('BEGIN');const r=await c.query("UPDATE nodes SET token_hash=$1,token_ciphertext=$2,status='pending',last_seen_at=NULL,updated_at=NOW() WHERE id=$3 AND status<>'disabled'",[tokenHash(token),encryptToken(token),id]);if(!r.rowCount){await c.query('ROLLBACK');h.send(res,404,{error:{code:'NODE_NOT_FOUND',message:'Active node not found.'}});return true;}await c.query("INSERT INTO audit_logs(actor_user_id,action,target_type,target_id) VALUES($1,'admin.node_token_rotated','node',$2)",[admin.id,id]);await c.query('COMMIT');row=(await c.query('SELECT * FROM nodes WHERE id=$1',[id])).rows[0];}
  catch(e){await c.query('ROLLBACK');throw e;}finally{c.release();}
  h.send(res,200,{data:{node:publicNode(row),token,tokenWarning:'The previous token is now invalid. This token is shown once.'}});return true;
 }
 const status=/^\/api\/v1\/admin\/nodes\/([0-9a-f-]{36})\/status$/.exec(url.pathname);
 if(req.method==='PATCH'&&status){
  const id=status[1],b=await h.readJson(req);if(!UUID_RE.test(id)||Object.keys(b).length!==1||!['active','disabled'].includes(b.status)){h.send(res,400,{error:{code:'VALIDATION_ERROR',message:'Status must be active or disabled.'}});return true;}
  const c=await getPool().connect();let row;
  try{await c.query('BEGIN');const r=await c.query('UPDATE nodes SET status=$1,updated_at=NOW() WHERE id=$2',[b.status==='active'?'pending':'disabled',id]);if(!r.rowCount){await c.query('ROLLBACK');h.send(res,404,{error:{code:'NODE_NOT_FOUND',message:'Node not found.'}});return true;}await c.query("INSERT INTO audit_logs(actor_user_id,action,target_type,target_id,metadata) VALUES($1,'admin.node_status_changed','node',$2,$3)",[admin.id,id,JSON.stringify({status:b.status})]);await c.query('COMMIT');row=(await c.query('SELECT * FROM nodes WHERE id=$1',[id])).rows[0];}
  catch(e){await c.query('ROLLBACK');throw e;}finally{c.release();}
  h.send(res,200,{data:{node:publicNode(row)}});return true;
 }
 return false;
}
module.exports={heartbeat,handleAdminNodeRoute,tokenHash,makeToken,validNodeUrl,decryptToken,encryptToken};
