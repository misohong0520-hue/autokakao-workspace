import {createHash,randomBytes,randomUUID} from 'node:crypto';
const hash=v=>createHash('sha256').update(v).digest('hex');
const valid=v=>typeof v==='string'&&/^[a-zA-Z0-9_-]{32}$/.test(v);
const fail=(res,status,error)=>res.status(status).json({error});
// Browser sees only a request ID. Only the installing PC holds the polling secret.
export function mountPcSetup({db,agent,member,kakao,rejectTasks}) {
  db.exec('CREATE TABLE IF NOT EXISTS personal_pc_setup(id TEXT PRIMARY KEY,secret TEXT NOT NULL,name TEXT NOT NULL,account TEXT NOT NULL,expires INTEGER NOT NULL,owner TEXT,session TEXT);');
  db.exec('CREATE TABLE IF NOT EXISTS personal_pc_setup_done(id TEXT PRIMARY KEY,owner TEXT NOT NULL,device TEXT NOT NULL,expires INTEGER NOT NULL);');
  if(!db.prepare('PRAGMA table_info(personal_pc_setup)').all().some(c=>c.name==='platform'))db.exec("ALTER TABLE personal_pc_setup ADD COLUMN platform TEXT NOT NULL DEFAULT 'win32'");
  const live=row=>row&&row.expires>Date.now();
  agent.post('/setup/start',(req,res)=>{
    const {secret,name,account,platform='win32'}=req.body??{};
    if(!['win32','darwin'].includes(platform))return fail(res,400,'지원하지 않는 PC 운영체제입니다.');
    if(!valid(secret)||typeof name!=='string'||!name.trim()||name.length>64||!/^[a-f0-9]{8,128}$/i.test(account??''))return fail(res,400,'PC 연결 정보를 확인하세요.');
    db.prepare('DELETE FROM personal_pc_setup WHERE expires<=?').run(Date.now());
    db.prepare('DELETE FROM personal_pc_setup_done WHERE expires<=?').run(Date.now());
    if(db.prepare('SELECT COUNT(*) n FROM personal_pc_setup').get().n>=1000)return fail(res,429,'설치 요청이 많습니다. 잠시 후 다시 시도하세요.');
    const id=randomBytes(24).toString('base64url'),expires=Date.now()+600000;
    db.prepare('INSERT INTO personal_pc_setup(id,secret,name,account,expires,platform) VALUES(?,?,?,?,?,?)').run(id,hash(secret),name.trim(),account,expires,platform);
    res.status(201).json({id,expiresAt:new Date(expires).toISOString()});
  });
  member.get('/setup/:id',(req,res)=>{
    if(!kakao(req.owner))return fail(res,403,'카카오로 로그인해 이 PC를 연결하세요.');
    const row=valid(req.params.id)&&db.prepare('SELECT * FROM personal_pc_setup WHERE id=?').get(req.params.id);
    if(!live(row)){
      const done=valid(req.params.id)&&db.prepare('SELECT * FROM personal_pc_setup_done WHERE id=? AND owner=? AND expires>?').get(req.params.id,req.owner,Date.now());
      if(done&&db.prepare('SELECT 1 FROM personal_pc WHERE id=? AND owner=? AND revoked=0').get(done.device,req.owner))return res.json({completed:true,device:done.device});
      return fail(res,410,'설치 연결이 만료됐습니다. PC 연결 프로그램에서 다시 연결하세요.');
    }
    if(row.owner&&row.owner!==req.owner)return fail(res,403,'다른 계정에서 연결 중인 PC입니다.');
    res.json({name:row.name,platform:row.platform,expiresAt:new Date(row.expires).toISOString(),approved:!!row.owner});
  });
  member.post('/setup/approve',(req,res)=>{
    const {id,confirmed}=req.body??{};
    if(!kakao(req.owner))return fail(res,403,'카카오로 로그인해 이 PC를 연결하세요.');
    if(!valid(id)||confirmed!==true)return fail(res,400,'본인의 PC와 카카오톡인지 확인하세요.');
    const row=db.prepare('SELECT * FROM personal_pc_setup WHERE id=?').get(id);
    if(!live(row))return fail(res,410,'설치 연결이 만료됐습니다. PC 연결 프로그램에서 다시 연결하세요.');
    if(row.owner)return fail(res,409,'이미 연결 승인을 마친 요청입니다.');
    db.prepare('UPDATE personal_pc_setup SET owner=?,session=? WHERE id=? AND owner IS NULL').run(req.owner,req.memberSession,id);
    res.json({ok:true});
  });
  member.post('/setup/cancel',(req,res)=>{
    const id=req.body?.id;
    if(!kakao(req.owner)||!valid(id))return fail(res,403,'PC 연결 요청을 확인하세요.');
    const row=db.prepare('SELECT * FROM personal_pc_setup WHERE id=?').get(id);
    if(row?.owner&&row.owner!==req.owner)return fail(res,403,'다른 계정의 요청입니다.');
    db.prepare('DELETE FROM personal_pc_setup WHERE id=?').run(id);
    res.json({ok:true});
  });
  agent.post('/setup/poll',(req,res)=>{
    const {id,secret}=req.body??{};
    if(!valid(id)||!valid(secret))return fail(res,400,'PC 연결 요청을 확인하세요.');
    const row=db.prepare('SELECT * FROM personal_pc_setup WHERE id=? AND secret=?').get(id,hash(secret));
    if(!live(row))return fail(res,410,'PC 연결이 만료됐습니다. 다시 연결하세요.');
    if(!row.owner)return res.status(202).json({pending:true});
    if(!kakao(row.owner)||!db.prepare('SELECT 1 FROM session WHERE id=? AND userId=? AND expiresAt>?').get(row.session,row.owner,Date.now())){
      db.prepare('DELETE FROM personal_pc_setup WHERE id=?').run(id);
      return fail(res,403,'로그인이 종료됐습니다. 다시 연결하세요.');
    }
    const device=randomUUID(),token=randomBytes(24).toString('base64url');
    db.exec('BEGIN IMMEDIATE');
    try{
      db.prepare('DELETE FROM personal_pc_setup WHERE id=?').run(id);
      db.prepare('UPDATE personal_pc SET revoked=1 WHERE owner=?').run(row.owner);
      db.prepare('DELETE FROM personal_pc_code WHERE owner=?').run(row.owner);
      db.prepare('DELETE FROM personal_pc_view WHERE owner=?').run(row.owner);
      db.prepare('INSERT INTO personal_pc(id,owner,name,account,token,seen,platform) VALUES(?,?,?,?,?,?,?)').run(device,row.owner,row.name,row.account,hash(token),Date.now(),row.platform);
      db.prepare('INSERT INTO personal_pc_view VALUES(?,?,?)').run(row.owner,row.session,device);
      db.prepare('INSERT INTO personal_pc_setup_done VALUES(?,?,?,?)').run(id,row.owner,device,row.expires);
      db.exec('COMMIT');
    }catch(e){db.exec('ROLLBACK');throw e;}
    rejectTasks(row.owner);
    res.status(201).json({id:device,token,account:row.account});
  });
}
