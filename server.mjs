import {createServer} from 'node:http'
import {DatabaseSync} from 'node:sqlite'
import {randomBytes,scryptSync,timingSafeEqual} from 'node:crypto'
import {existsSync,readFileSync} from 'node:fs'
import {fileURLToPath} from 'node:url'
import {excelAction} from './excel.mjs'
process.chdir(fileURLToPath(new URL('.',import.meta.url)))
process.umask(0o077)
const port=Number(process.env.PORT||4317),host='127.0.0.1:'+port,db=new DatabaseSync(process.env.DB||'ptru.sqlite')
const run=(sql,...a)=>db.prepare(sql).run(...a),one=(sql,...a)=>db.prepare(sql).get(...a),all=sql=>db.prepare(sql).all()
db.exec(`CREATE TABLE IF NOT EXISTS users(id INTEGER PRIMARY KEY,login TEXT UNIQUE,name TEXT,role TEXT,pass TEXT,enabled INTEGER DEFAULT 1);
CREATE TABLE IF NOT EXISTS cards(id INTEGER PRIMARY KEY,region TEXT,num INTEGER,kind TEXT,status TEXT DEFAULT '미등록',editor TEXT DEFAULT '',stamp TEXT DEFAULT '',UNIQUE(region,num));`)
if(!one('SELECT id FROM cards')){
 db.exec('BEGIN')
 for(const [i,[region,n]] of Object.entries({둔포:64,포승:47,발안:86,'천안 신부동':30,'천안 쌍용동':1,성환:15,오산:6,청북:4,'발안 서부':48,안중:55,조암:12}).entries()){
 for(let j=1;j<=n;j++)if(region!='성환'||j!=5)run('INSERT INTO cards(region,num,kind) VALUES(?,?,?)',region,j,i<5?'회중':'집단')
 }
 db.exec('COMMIT')
}
const sessions=new Map(),rand=()=>randomBytes(32).toString('hex'),hash=(p,s)=>scryptSync(p,s,64),fail=m=>{throw Error(m)}
const colors=(existsSync('colors.json')?JSON.parse(readFileSync('colors.json','utf8')):{})
const links=(existsSync('sheets.json')?JSON.parse(readFileSync('sheets.json','utf8')):{})
const archive=existsSync('records.sqlite')?new DatabaseSync('records.sqlite'):null
archive?.exec("CREATE TABLE IF NOT EXISTS modes(k PRIMARY KEY,letter INTEGER); CREATE TABLE IF NOT EXISTS revisions(id PRIMARY KEY,version INTEGER)")
db.exec('CREATE TABLE IF NOT EXISTS applications(id INTEGER PRIMARY KEY AUTOINCREMENT,owner INTEGER,day TEXT,start TEXT,finish TEXT,transport TEXT,service TEXT,team TEXT,memo TEXT)')
db.exec('CREATE TABLE IF NOT EXISTS delegates(id INTEGER PRIMARY KEY)')
archive?.exec('CREATE TABLE IF NOT EXISTS ordering(k PRIMARY KEY, sequence TEXT)')
db.exec('CREATE TABLE IF NOT EXISTS removers(id INTEGER PRIMARY KEY)')
archive?.exec('CREATE TABLE IF NOT EXISTS removed(id INTEGER PRIMARY KEY); CREATE TABLE IF NOT EXISTS unit_order(id INTEGER PRIMARY KEY,position INTEGER)')
db.exec('CREATE TABLE IF NOT EXISTS zone_editors(id INTEGER PRIMARY KEY)')
archive?.exec('CREATE TABLE IF NOT EXISTS address_modes(k TEXT,street TEXT,letter INTEGER,PRIMARY KEY(k,street))')
db.exec('CREATE TABLE IF NOT EXISTS progress(k PRIMARY KEY, data TEXT, version INTEGER)')
const progressKeys=['visitStart','visitStarter','visitEnd','visitFinisher','inviteStart','inviteStarter','inviteEnd','inviteFinisher','thirdStart','thirdStarter','thirdEnd','thirdFinisher','firstBuilding','lastBuilding']
function initialProgress(k){
 const doc=archive.prepare('SELECT raw FROM documents WHERE k=?').get(k)
 const values={}
 if(!doc)return values
 const group=one("SELECT kind FROM cards WHERE region||':'||num=?",k)?.kind==='집단'
 if(group){
 for(const tab of JSON.parse(doc.raw)){
 for(const [r,cells] of Object.entries(tab.rows)){
 if(Number(r)>44)continue
 const title=Object.values(cells).join(' ').match(/([123])차\s*방문/)
 if(!title)continue
 const prefix=({1:'visit',2:'invite',3:'third'})[title[1]]
 const start=Object.entries(cells).find(([,v])=>/시작\s*날짜|방문\s*날짜/.test(v))
 const end=Object.entries(cells).find(([,v])=>/완료\s*날짜/.test(v))
 if(!start)continue
 const next=col=>String.fromCharCode(col.charCodeAt(0)+1)
 // Some sheets place the single visit date in column G.
 const startCol=end?next(start[0]):'G'
 const names=tab.rows[Number(r)+1]||{}
 values[prefix+'Start']=cells[startCol]||''
 values[prefix+'Starter']=names[startCol]||''
 values[prefix+'End']=end?cells[next(end[0])]||'':''
 values[prefix+'Finisher']=end?names[next(end[0])]||'':''
 }
 }
 return values
 }
 for(const tab of JSON.parse(doc.raw)){
 const rows=tab.rows
 for(const [r,cells] of Object.entries(rows)){
 if(Number(r)>44)continue
 for(const [col,label] of Object.entries(cells)){
 const text=label.replace(/\s/g,'')
 const next=String.fromCharCode(col.charCodeAt(0)+1)
 if(text.includes('시작건물번호'))values.firstBuilding=cells[String.fromCharCode(col.charCodeAt(0)+2)]||cells[next]||''
 if(text.includes('마친건물번호'))values.lastBuilding=cells[String.fromCharCode(col.charCodeAt(0)+2)]||cells[next]||''
 if(!text.includes('시작날짜'))continue
 const prefix=Object.values(cells).some(v=>v.includes('초대장'))?'invite':'visit'
 const end=Object.keys(cells).find(c=>cells[c].replace(/\s/g,'').includes('완료날짜'))
 if(!end)continue
 const right=String.fromCharCode(end.charCodeAt(0)+1)
 const names=rows[Number(r)+1]||{}
 values[prefix+'Start']=cells[next]||''
 values[prefix+'Starter']=names[next]||''
 values[prefix+'End']=cells[right]||''
 values[prefix+'Finisher']=names[right]||''
 }
 }
 }
 return values
}
archive?.exec('CREATE TABLE IF NOT EXISTS shops(id INTEGER PRIMARY KEY)')
db.exec('CREATE TABLE IF NOT EXISTS day_plans(day PRIMARY KEY,details TEXT); CREATE TABLE IF NOT EXISTS application_notes(id PRIMARY KEY,details TEXT)')
const planKeys=['leaders','leader','area','notice','arrangement','place','zoomTime','zoomId','zoomPassword','zoomLink','standPlace','standLeader']
function details(data,keys){
 const result={}
 for(const key of keys){
 const value=data[key]??''
 if(typeof value!=='string'||value.length>1000)fail('입력 내용을 확인하세요.')
 result[key]=value.trim()
 }
 return result
}
db.exec('CREATE TABLE IF NOT EXISTS sheet_applications(weekday INTEGER PRIMARY KEY,data TEXT,stamp TEXT)')
let attempts=[]
createServer(async(req,res)=>{
 res.setHeader('Cache-Control','no-store')
 res.setHeader('X-Frame-Options','DENY')
 res.setHeader('X-Content-Type-Options','nosniff')
 const send=o=>{res.setHeader('Content-Type','application/json; charset=utf-8');res.end(JSON.stringify(o))}
 try{
 if(req.headers.host!==host)fail('주소를 확인하세요.')
 if(req.url==='/'&&req.method==='GET'){res.setHeader('Content-Type','text/html; charset=utf-8');return res.end(readFileSync('index.html'))}
 if(req.method==='GET'&&req.url==='/overview.svg'){
 const token=req.headers.cookie?.match(/(?:^|; )ptru=([a-f0-9]+)/)?.[1],session=sessions.get(token)
 if(!session||session.until<Date.now()||!one('SELECT id FROM users WHERE enabled=1 AND id=?',session.id)){res.statusCode=401;return res.end()}
 if(existsSync('overview.png')){res.setHeader('Content-Type','image/png');return res.end(readFileSync('overview.png'))}
 res.setHeader('Content-Type','image/svg+xml')
 return res.end(readFileSync('overview.svg'))
 }
 if(req.method!=='POST'||req.headers.origin!=='http://'+host||req.headers['content-type']!=='application/json')fail('허용되지 않은 요청입니다.')
 let raw='';req.setEncoding('utf8');for await(const part of req){raw+=part;if(raw.length>(['/excelPreview','/excelApply'].includes(req.url)?8500000:65536))fail('입력이 너무 깁니다.')}
 const b=JSON.parse(raw),action=req.url,key=req.headers.cookie?.match(/(?:^|; )ptru=([a-f0-9]+)/)?.[1],now=Date.now()
 for(const [k,v] of sessions)if(v.until<now)sessions.delete(k)
 const fields='id,login,name,role,enabled',setup=!one('SELECT id FROM users'),u=one('SELECT '+fields+' FROM users WHERE enabled=1 AND id=?',sessions.get(key)?.id||0)
 if(action==='/state')return send({setup,u,links:u&&existsSync('extra-links.json')?JSON.parse(readFileSync('extra-links.json','utf8')):{}})
 if(action==='/logout'){sessions.delete(key);res.setHeader('Set-Cookie','ptru=; Path=/; Max-Age=0; HttpOnly; SameSite=Strict');return send({})}
 const login=String(b.login||'').trim().toLowerCase(),p=String(b.pass||''),name=String(b.name||'').trim()
 function start(id){sessions.delete(key);let k=rand();sessions.set(k,{id,until:now+28800000});res.setHeader('Set-Cookie','ptru='+k+'; Path=/; HttpOnly; SameSite=Strict');return send({})}
 if(action==='/login'){
 attempts=attempts.filter(x=>now-x<60000);if(attempts.length>=12)fail('잠시 후 다시 시도하세요.')
 attempts.push(now)
 const a=one('SELECT * FROM users WHERE login=?',login),[s,h]=a?.pass.split(':')||[rand(),rand()+rand()]
 if(!timingSafeEqual(hash(p,s),Buffer.from(h,'hex'))||!a?.enabled)fail('아이디와 비밀번호 또는 계정 상태를 확인하세요.')
 attempts.pop();return start(a.id)
 }
 const admin=u?.role==='관리자'
 if((action==='/setup'&&setup)||(action==='/create'&&admin)){
 if(!/^[a-z0-9._-]{3,32}$/.test(login)||!name||name.length>32||p.length<12||p.length>128)fail('이름과 아이디 형식, 비밀번호 길이를 확인하세요.')
 if(one('SELECT id FROM users WHERE login=?',login))fail('이미 등록된 아이디입니다.')
 let s=rand(),id=run('INSERT INTO users(login,name,role,pass) VALUES(?,?,?,?)',login,name,setup?'관리자':b.role==='공용'?'공용':'전도인',s+':'+hash(p,s).toString('hex')).lastInsertRowid
 return setup?start(id):send({})
 }
 if(!u){res.statusCode=401;fail('로그인이 필요합니다.')}
 if(action==='/dayPlan'&&admin){
 if(!/^\d{4}-\d{2}-\d{2}$/.test(b.day)||!Number.isFinite(Date.parse(b.day))||new Date(b.day).getUTCDay()===1)fail('봉사 날짜를 확인하세요.')
 const plan=details(b,planKeys)
 if(plan.zoomLink&&!/^https:\/\//i.test(plan.zoomLink))fail('Zoom 링크는 https://로 시작해야 합니다.')
 run('INSERT OR REPLACE INTO day_plans VALUES(?,?)',b.day,JSON.stringify(plan))
 return send({})
 }
 if(action==='/applications'){
 const today=new Date().toLocaleDateString('sv-SE',{timeZone:'Asia/Seoul'})
 const rows=db.prepare('SELECT a.*,users.name FROM applications a JOIN users ON users.id=a.owner WHERE ? OR owner=? ORDER BY day,start,team').all(Number(admin),u.id)
 const plan=one('SELECT details FROM day_plans WHERE day=?',String(b.day||''))
 const guidance=plan&&u.role!=='공용'?JSON.parse(plan.details):{}
 const source=admin?db.prepare('SELECT weekday,data,stamp FROM sheet_applications WHERE ? OR weekday=? ORDER BY weekday').all(Number(!b.day),new Date(b.day+'T00:00:00Z').getUTCDay()||0):[]
 return send({source:source.map(r=>({weekday:r.weekday,stamp:r.stamp,...JSON.parse(r.data)})),today,plan:guidance,rows:rows.map(r=>({...r,...JSON.parse(one('SELECT details FROM application_notes WHERE id=?',r.id)?.details||'{}')}))})
 }
 if(action==='/apply'&&u.role!=='공용'){
 const {day,start,finish,transport,service,team,memo}=b
 const date=new Date(day+'T00:00:00Z')
 const today=new Date().toLocaleDateString('sv-SE',{timeZone:'Asia/Seoul'})
 if(!/^\d{4}-\d\d-\d\d$/.test(day)||!Number.isFinite(+date)||date.toISOString().slice(0,10)!==day||day<today||date.getUTCDay()===1)fail('오늘 이후 화요일~일요일을 선택하세요.')
 const time=/^([01]\d|2[0-3]):[0-5]\d$/
 if(!time.test(start)||!time.test(finish)||start>=finish)fail('참여 시간을 확인하세요.')
 if(!['가능','필요','해당 없음'].includes(transport)||typeof service!=='string'||!service.trim()||service.length>40||typeof memo!=='string'||memo.length>500||typeof team!=='string'||team.length>30||service==='전시대'&&!team.trim())fail('신청 내용을 확인하세요.')
 if(one('SELECT id FROM applications WHERE owner=? AND day=? AND start<? AND finish>?',u.id,day,finish,start))fail('이미 신청한 시간과 겹칩니다.')
 const extra=details(b,['participant','standMembers','standTime','standEnd'])
 if(service==='전시대'&&(extra.standTime||extra.standEnd)&&(!time.test(extra.standTime)||!time.test(extra.standEnd)||extra.standTime>=extra.standEnd))fail('전시대 시간을 확인하세요.')
 db.exec('BEGIN IMMEDIATE')
 try{
 const id=run('INSERT INTO applications(owner,day,start,finish,transport,service,team,memo) VALUES(?,?,?,?,?,?,?,?)',u.id,day,start,finish,transport,service,service==='전시대'?team:'',memo).lastInsertRowid
 run('INSERT INTO application_notes VALUES(?,?)',id,JSON.stringify(extra))
 db.exec('COMMIT')
 }catch(e){db.exec('ROLLBACK');throw e}
 return send({})
 }
 if(action==='/cancelApplication'&&u.role!=='공용'){
 if(!run('DELETE FROM applications WHERE id=? AND owner=?',Number(b.id),u.id).changes)fail('본인 신청만 취소할 수 있습니다.')
 return send({})
 }
 if(action==='/users'&&admin)return send(all('SELECT '+fields+',exists(select 1 from delegates where delegates.id=users.id) delegated,exists(select 1 from removers where removers.id=users.id) removable,exists(select 1 from zone_editors where zone_editors.id=users.id) zoneEditor FROM users ORDER BY id DESC'))
 if(action==='/delegate'&&admin){
 const id=Number(b.id)
 if(!one("SELECT id FROM users WHERE role='전도인' AND id=?",id))fail('전도인 계정을 선택하세요.')
 const table=b.zone?'zone_editors':b.remove?'removers':'delegates'
 run(b.enabled?'INSERT OR IGNORE INTO '+table+' VALUES(?)':'DELETE FROM '+table+' WHERE id=?',id)
 return send({})
 }
 const canMove=u.role==='전도인'&&!!one('SELECT id FROM delegates WHERE id=?',u.id)
 const canDelete=admin||u.role==='전도인'&&!!one('SELECT id FROM removers WHERE id=?',u.id)
 if(['/removeUnit','/restoreUnit','/moveUnit'].includes(action)&&archive){
 const moving=action==='/moveUnit'
 if(moving?!canMove:!canDelete)fail('권한이 없습니다.')
 const row=archive.prepare('SELECT rowid id,k,street,unit FROM records WHERE rowid=? AND k=?').get(Number(b.id),b.k)
 if(!row)fail('세대를 확인하세요.')
 if(moving){
 const ids=archive.prepare('SELECT rowid id FROM records WHERE k=? AND trim(street)=trim(?) AND rowid NOT IN (SELECT id FROM removed) ORDER BY coalesce((SELECT position FROM unit_order WHERE id=records.rowid),999999),length(unit),unit,rowid').all(row.k,row.street).map(r=>r.id)
 const i=ids.indexOf(row.id),j=i+b.direction
 if(i<0||![-1,1].includes(b.direction)||j<0||j>=ids.length)fail('순서를 확인하세요.')
 ;[ids[i],ids[j]]=[ids[j],ids[i]]
 archive.exec('BEGIN IMMEDIATE')
 try{
 const save=archive.prepare('INSERT OR REPLACE INTO unit_order VALUES(?,?)')
 ids.forEach((id,index)=>save.run(id,index))
 archive.exec('COMMIT')
 }catch(e){archive.exec('ROLLBACK');throw e}
 }else{
 const restore=action==='/restoreUnit'
 if(restore&&archive.prepare('SELECT 1 FROM records WHERE k=? AND trim(street)=trim(?) AND trim(unit)=trim(?) AND rowid NOT IN (SELECT id FROM removed)').get(row.k,row.street,row.unit))fail('같은 세대가 이미 등록되어 있습니다.')
 const change=archive.prepare(restore?'DELETE FROM removed WHERE id=?':'INSERT OR IGNORE INTO removed VALUES(?)').run(row.id)
 if(!change.changes)fail('기록을 새로고침하세요.')
 archive.prepare('INSERT INTO revisions VALUES(?,1) ON CONFLICT(id) DO UPDATE SET version=version+1').run(row.id)
 }
 return send({})
 }
 if(['/addAddress','/moveAddress'].includes(action)&&archive&&u.role!=='공용'){
 const k=b.k
 if(!archive.prepare('SELECT k FROM documents WHERE k=?').get(k))fail('카드를 확인하세요.')
 const street=String(b.street||'').trim(),unit=String(b.unit||'').trim()
 if(!street||street.length>300)fail('주소를 확인하세요.')
 const sequence=JSON.parse(archive.prepare('SELECT sequence FROM ordering WHERE k=?').get(k)?.sequence||'[]')
 const addresses=archive.prepare('SELECT DISTINCT trim(street) street FROM records WHERE k=? AND rowid NOT IN (SELECT id FROM removed) ORDER BY street').all(k).map(a=>a.street)
 const order=[...sequence,...addresses.filter(a=>!sequence.includes(a))]
 if(action==='/moveAddress'){
 if(!admin&&!canMove)fail('주소 순서 변경 권한이 없습니다.')
 const i=order.indexOf(street),j=i+b.direction
 if(i<0||![-1,1].includes(b.direction)||j<0||j>=order.length)fail('순서를 확인하세요.')
 ;[order[i],order[j]]=[order[j],order[i]]
 archive.prepare('INSERT OR REPLACE INTO ordering VALUES(?,?)').run(k,JSON.stringify(order))
 }else{
 if(!unit||unit.length>60)fail('호수를 확인하세요.')
 if(addresses.includes(street)!==b.existing)fail('주소를 다시 확인하세요.')
 if(archive.prepare('SELECT 1 FROM records WHERE k=? AND trim(street)=? AND trim(unit)=? AND rowid NOT IN (SELECT id FROM removed)').get(k,street,unit))fail('이미 등록된 호수입니다.')
 archive.prepare("INSERT INTO records VALUES(?,0,?,?,'','','','','','','','','','','')").run(k,street,unit)
 }
 return send({})
 }
 if(action==='/credentials'&&admin){
 const target=one('SELECT id,login FROM users WHERE id=?',Number(b.id))
 if(!target||target.login!==b.previous)fail('계정 정보를 새로고침하세요.')
 if(!/^[a-z0-9._-]{3,32}$/.test(login))fail('아이디는 영문, 숫자, 점, 밑줄, 하이픈으로 3~32자만 가능합니다.')
 if(p&&(p.length<12||p.length>128||p!==b.confirm))fail('새 비밀번호는 12~128자로 두 번 동일하게 입력하세요.')
 if(!p&&login===target.login)fail('변경할 아이디 또는 새 비밀번호를 입력하세요.')
 if(one('SELECT id FROM users WHERE login=? AND id<>?',login,target.id))fail('이미 등록된 아이디입니다.')
 attempts=attempts.filter(x=>now-x<60000)
 if(attempts.length>=12)fail('잠시 후 다시 시도하세요.')
 const [salt,digest]=one('SELECT pass FROM users WHERE id=?',u.id).pass.split(':')
 if(!timingSafeEqual(hash(String(b.current||''),salt),Buffer.from(digest,'hex'))){
 attempts.push(now);fail('현재 관리자 비밀번호를 확인하세요.')
 }
 if(p){
 const s=rand()
 run('UPDATE users SET login=?,pass=? WHERE id=?',login,s+':'+hash(p,s).toString('hex'),target.id)
 }else run('UPDATE users SET login=? WHERE id=?',login,target.id)
 for(const [k,v] of sessions)if(v.id===target.id)sessions.delete(k)
 return target.id===u.id?start(u.id):send({})
 }
 if(action==='/toggle'&&admin){
 run("UPDATE users SET enabled=1-enabled WHERE id=? AND role!='관리자'",Number(b.id))
 for(let [k,v] of sessions)if(v.id===Number(b.id))sessions.delete(k)
 return send({})
 }
 if(action==='/bulkRemove'&&admin&&archive){
 if(!Array.isArray(b.ids)||!b.ids.length||b.ids.some(id=>!Number.isSafeInteger(id))||new Set(b.ids).size!==b.ids.length)fail('선택한 세대를 확인하세요.')
 const remove=archive.prepare('INSERT OR IGNORE INTO removed SELECT rowid FROM records WHERE k=? AND rowid=?')
 const bump=archive.prepare('INSERT INTO revisions VALUES(?,1) ON CONFLICT(id) DO UPDATE SET version=version+1')
 archive.exec('BEGIN IMMEDIATE')
 try{
 for(const id of b.ids){
 if(!remove.run(b.k,id).changes)fail('선택한 세대가 변경되었습니다. 새로고침하세요.')
 bump.run(id)
 }
 archive.exec('COMMIT')
 }catch(e){archive.exec('ROLLBACK');throw e}
 return send({})
 }
 if(action==='/recordSave'&&u.role!=='공용'&&archive){
 const row=archive.prepare('SELECT k FROM records WHERE rowid=? AND rowid NOT IN (SELECT id FROM removed)').get(Number(b.id))
 if(!row)fail('기록을 찾을 수 없습니다.')
 const fields=['language','outcome','gender','visited','met','hour','memo','sent','publication','reply']
 const changes=Object.entries(b.changes||{})
 if(!changes.length||changes.some(([f,v])=>!fields.includes(f)||typeof v!=='string'||v.length>3000))fail('입력을 확인하세요.')
 const version=archive.prepare('SELECT version FROM revisions WHERE id=?').get(b.id)?.version||0
 if(version!==b.version)fail('다른 사용자가 수정했습니다. 다시 열어 주세요.')
 archive.exec('BEGIN IMMEDIATE')
 try{
 archive.prepare('UPDATE records SET '+changes.map(([f])=>f+'=?').join(',')+' WHERE rowid=?').run(...changes.map(([,v])=>v),b.id)
 archive.prepare('INSERT OR REPLACE INTO revisions VALUES(?,?)').run(b.id,version+1)
 archive.exec('COMMIT')
 }catch(e){archive.exec('ROLLBACK');throw e}
 return send({version:version+1})
 }
 const canZone=admin||u.role==='전도인'&&!!one('SELECT id FROM zone_editors WHERE id=?',u.id)
 if(['/excelExport','/excelPreview','/excelApply'].includes(action)&&archive){
 if(action!=='/excelExport'&&u.role==='공용')fail('입력 권한이 없습니다.')
 return send(excelAction({action,b,archive,db,canZone,progressKeys,initialProgress,fail}))
 }
 if(action==='/renameAddress'&&archive){
 if(!canZone)fail('구역 수정 권한이 없습니다.')
 const {k,street}=b
 const next=String(b.next||'').trim()
 if(!next||next.length>300||typeof street!=='string')fail('주소를 확인하세요.')
 const addresses=archive.prepare('SELECT DISTINCT trim(street) street FROM records WHERE k=? ORDER BY street').all(k).map(a=>a.street)
 if(!addresses.includes(street)||addresses.includes(next))fail('주소가 변경되었거나 이미 존재합니다.')
 const order=JSON.parse(archive.prepare('SELECT sequence FROM ordering WHERE k=?').get(k)?.sequence||'[]')
 const sequence=[...order,...addresses.filter(a=>!order.includes(a))].map(a=>a===street?next:a)
 archive.exec('BEGIN IMMEDIATE')
 try{
 archive.prepare('UPDATE records SET street=? WHERE k=? AND trim(street)=?').run(next,k,street)
 archive.prepare('UPDATE address_modes SET street=? WHERE k=? AND street=?').run(next,k,street)
 archive.prepare('INSERT OR REPLACE INTO ordering VALUES(?,?)').run(k,JSON.stringify(sequence))
 archive.exec('COMMIT')
 }catch(e){archive.exec('ROLLBACK');throw e}
 return send({})
 }
 if(action==='/shop'&&archive){
 if(!canZone)fail('구역 수정 권한이 없습니다.')
 if(typeof b.shop!=='boolean'||!archive.prepare('SELECT 1 FROM records WHERE k=? AND rowid=? AND rowid NOT IN (SELECT id FROM removed)').get(b.k,b.id))fail('세대를 확인하세요.')
 archive.prepare(b.shop?'INSERT OR IGNORE INTO shops VALUES(?)':'DELETE FROM shops WHERE id=?').run(b.id)
 return send({})
 }
 if(action==='/renameUnit'&&archive){
 if(!canZone)fail('구역 수정 권한이 없습니다.')
 const next=String(b.next||'').trim()
 if(!next||next.length>60)fail('호수를 확인하세요.')
 const row=archive.prepare('SELECT street,unit FROM records WHERE k=? AND rowid=? AND rowid NOT IN (SELECT id FROM removed)').get(b.k,b.id)
 if(!row||row.unit!==b.previous)fail('세대 정보를 새로고침하세요.')
 if(archive.prepare('SELECT 1 FROM records WHERE k=? AND trim(street)=trim(?) AND trim(unit)=? AND rowid!=? AND rowid NOT IN (SELECT id FROM removed)').get(b.k,row.street,next,b.id))fail('이미 등록된 호수입니다.')
 archive.prepare('UPDATE records SET unit=? WHERE rowid=?').run(next,b.id)
 return send({})
 }
 if(action==='/addressMode'&&archive){
 if(!canZone)fail('구역 수정 권한이 없습니다.')
 if(typeof b.letter!=='boolean'||typeof b.street!=='string'||!b.street.trim()||!archive.prepare('SELECT 1 FROM records WHERE k=? AND trim(street)=? AND rowid NOT IN (SELECT id FROM removed)').get(b.k,b.street))fail('주소를 확인하세요.')
 archive.prepare('INSERT OR REPLACE INTO address_modes VALUES(?,?,?)').run(b.k,b.street,Number(b.letter))
 return send({})
 }
 if(action==='/progress'&&u.role!=='공용'&&archive){
 if(!Object.hasOwn(links,b.k)||!archive.prepare('SELECT 1 FROM documents WHERE k=?').get(b.k))fail('카드를 확인하세요.')
 const values={}
 for(const key of progressKeys){
 const value=b.values?.[key]
 if(typeof value!=='string'||value.length>100)fail('입력 내용을 확인하세요.')
 if(/(Start|End)$/.test(key)&&value&&!/^\d{4}-\d{2}-\d{2}$/.test(value))fail('날짜를 확인하세요.')
 values[key]=value.trim()
 }
 for(const prefix of ['visit','invite','third']){
 if(values[prefix+'Start']&&values[prefix+'End']&&values[prefix+'Start']>values[prefix+'End'])fail('완료 날짜는 시작 날짜 이후여야 합니다.')
 }
 const current=one('SELECT version FROM progress WHERE k=?',b.k)?.version||0
 if(current!==b.version)fail('다른 사용자가 수정했습니다. 다시 열어 주세요.')
 run('INSERT OR REPLACE INTO progress VALUES(?,?,?)',b.k,JSON.stringify(values),current+1)
 return send({version:current+1})
 }
 if(action==='/records'){
 if(!archive)fail('가져온 데이터가 없습니다.')
 const k=String(b.k||'')
 if(k&&!Object.hasOwn(links,k))fail('등록되지 않은 카드입니다.')
 if(b.raw&&k&&admin){
 const doc=archive.prepare('SELECT raw,stamp FROM documents WHERE k=?').get(k)
 if(!doc)fail('원본 데이터가 없습니다.')
 return send({tabs:JSON.parse(doc.raw),stamp:doc.stamp,pics:archive.prepare('select idx from pictures where k=?').all(k)})
 }
 if(b.image!==undefined&&k){
 const pic=archive.prepare('select mime,data from pictures where k=? and idx=?').get(k,Number(b.image))
 if(!pic)fail('이미지가 없습니다.')
 return send({src:'data:'+pic.mime+';base64,'+Buffer.from(pic.data).toString('base64')})
 }
 let q=String(b.q||'').trim().slice(0,100),page=Math.max(0,parseInt(b.page)||0)
 const where=" WHERE rowid NOT IN (SELECT id FROM removed) AND (?='' OR k=?) AND (?='' OR instr(lower(k||' '||street||' '||unit||' '||language||' '||outcome||' '||gender||' '||visited||' '||met||' '||hour||' '||memo||' '||tab||' '||sent||' '||publication||' '||reply),lower(?))>0)"
 let args=[k,k,q,q]
 const saved=k&&one('SELECT data,version FROM progress WHERE k=?',k)
 return send({hasMap:!!(k&&archive.prepare('SELECT 1 FROM pictures WHERE k=? AND idx=0').get(k)),progress:k?(saved?JSON.parse(saved.data):initialProgress(k)):{},progressVersion:saved?.version||0,canMoveAddress:admin||canMove,canZone,addressModes:k?archive.prepare('SELECT street,letter FROM address_modes WHERE k=?').all(k):[],canDelete,deleted:canDelete&&k?archive.prepare('SELECT rowid id,street,unit FROM records WHERE k=? AND rowid IN (SELECT id FROM removed)').all(k):[],canMove,order:k?JSON.parse(archive.prepare('SELECT sequence FROM ordering WHERE k=?').get(k)?.sequence||'[]'):[],summary:archive.prepare("select k,n,coalesce((select letter from modes where modes.k=documents.k),exists(select 1 from records where records.k=documents.k and (sent!='' or publication!='' or reply!=''))) letter from documents").all(),total:archive.prepare('select count(*) n from records'+where).get(...args).n,rows:archive.prepare('select rowid id,exists(select 1 from shops where shops.id=records.rowid) shop,coalesce((select version from revisions where id=records.rowid),0) version,street,unit,language,outcome,gender,visited,met,hour,memo,sent,publication,reply from records'+where+' ORDER BY trim(street),coalesce((SELECT position FROM unit_order WHERE id=records.rowid),999999),length(unit),unit,rowid LIMIT '+(k?-1:100)+' OFFSET ?').all(...args,page*100)})
 }
 if(action==='/cards'){
 const totals=new Map()
 if(archive){
 const counts=archive.prepare(`SELECT k,count(*) total,
 sum(CASE WHEN trim(outcome)<>'' AND lower(trim(outcome)) NOT IN ('выбор/선택','선택','выбор','지우기','.') THEN 1 ELSE 0 END) visited
 FROM records WHERE rowid NOT IN (SELECT id FROM removed) AND trim(unit)<>'' GROUP BY k`).all()
 for(const count of counts)totals.set(count.k,count)
 }
 return send(all('SELECT '+(u.role==='공용'?'id,region,num,kind,status,stamp':'*')+' FROM cards ORDER BY id').map(c=>{
 const key=c.region+':'+c.num
 const count=totals.get(key)
 const source=colors[key]
 const status=({FF0000:c.kind==='집단'?'1차 방문 완료':'완료',FF00FF:'진행 중',FF9900:c.kind==='집단'?'2차 방문 완료':'초대장 배부 완료','6AA84F':'3차 방문 완료','5C86DC':'미완료','4A86E8':'미완료'})[source]
 if(u.role==='공용')c.stamp=c.stamp?'changed':''
 return {...c,status:!c.stamp&&status?status:c.status,source:!c.stamp?source:null,sheet:links[key]||null,total:count?.total||0,visited:count?.visited||0}
 }))
 }
 if(action==='/save'&&u.role!=='공용'){
 let c=one('SELECT * FROM cards WHERE id=?',Number(b.id))
 if(!c||!['미등록','미완료','진행 중','완료',...(c.kind==='회중'?['초대장 배부 완료']:['1차 방문 완료','2차 방문 완료','3차 방문 완료'])].includes(b.status))fail('상태를 확인하세요.')
 if(!run('UPDATE cards SET status=?,editor=?,stamp=? WHERE id=? AND stamp=?',b.status,u.name,new Date().toISOString(),c.id,b.stamp).changes)fail('변경된 카드입니다. 새로고침하세요.')
 return send({})
 }
 fail('권한이 없습니다.')
 }catch(e){if(res.statusCode===200)res.statusCode=400;send({error:/^[가-힣]/.test(e.message)?e.message:'요청을 처리할 수 없습니다.'})}
}).listen(port,'127.0.0.1',()=>console.log('http://'+host))
