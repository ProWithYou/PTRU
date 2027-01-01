import {spawnSync} from 'node:child_process'
const fields={k:'구역',id:'기록 ID',version:'버전',street:'주소',unit:'호수',language:'언어',outcome:'결과',gender:'성별·가구',visited:'날짜',met:'마지막 만남',hour:'시간',memo:'메모',sent:'발송일',publication:'출판물',reply:'회신'}
const labels={visitStart:'1차/방문 시작 날짜',visitStarter:'1차/시작 전도인',visitEnd:'1차/방문 완료 날짜',visitFinisher:'1차/완료 전도인',inviteStart:'2차/초대장 시작 날짜',inviteStarter:'2차/시작 전도인',inviteEnd:'2차/초대장 완료 날짜',inviteFinisher:'2차/완료 전도인',thirdStart:'3차 시작 날짜',thirdStarter:'3차 시작 전도인',thirdEnd:'3차 완료 날짜',thirdFinisher:'3차 완료 전도인',firstBuilding:'시작 건물 번호',lastBuilding:'마친 건물 번호'}
const keys=Object.keys(fields), editable=keys.slice(5)
function helper(input,fail){
 const p=spawnSync('python3',['-B','excel.py'],{input:JSON.stringify(input),encoding:'utf8',maxBuffer:40*1024*1024,timeout:20000})
 if(p.status!==0)fail('엑셀 처리 도구를 실행할 수 없습니다. Python 3 설치를 확인하세요.')
 let out;try{out=JSON.parse(p.stdout)}catch{fail('엑셀 파일을 처리할 수 없습니다.')}
 if(out.error)fail(out.error)
 return out
}
function dateValue(v){
 if(/^\d+(\.\d+)?$/.test(v)&&Number(v)>=61&&Number(v)<2958466){
  return new Date(Date.UTC(1899,11,30)+Math.floor(Number(v))*86400000).toISOString().slice(0,10)
 }
 return v
}
export function excelAction({action,b,archive,db,canZone,progressKeys,initialProgress,fail}){
 const k=b.k
 if(typeof k!=='string'||!archive.prepare('SELECT 1 FROM documents WHERE k=?').get(k))fail('구역을 확인하세요.')
 const getProgress=()=>{const saved=db.prepare('SELECT data,version FROM progress WHERE k=?').get(k);return {values:saved?JSON.parse(saved.data):initialProgress(k),version:saved?.version||0}}
 const select=archive.prepare('SELECT rowid id,street,unit,language,outcome,gender,visited,met,hour,memo,sent,publication,reply,coalesce((SELECT version FROM revisions WHERE id=records.rowid),0) version FROM records WHERE k=? AND rowid NOT IN (SELECT id FROM removed) ORDER BY street,unit,rowid')
 if(action==='/excelExport'){
  const p=getProgress()
  const rows=[keys.map(f=>fields[f]),...select.all(k).map(r=>keys.map(f=>f==='k'?k:r[f]??''))]
  const progress=[['구역','항목','값','버전'],...progressKeys.map(f=>[k,labels[f],p.values[f]||'',p.version])]
  return helper({mode:'export',sheets:[['기록',rows],['진행상황',progress]]},fail)
 }
 if(typeof b.file!=='string'||b.file.length>8400000||!b.file)fail('엑셀 파일을 확인하세요.')
 const sheets=helper({mode:'import',file:b.file},fail).sheets
 if(!sheets?.['기록']?.length)fail('기록 시트가 필요합니다.')
 const [headers,...rows]=sheets['기록']
 const mapped=headers.map(h=>keys.find(f=>fields[f]===h))
 if(new Set(mapped.filter(Boolean)).size!==mapped.filter(Boolean).length||!['k','id','version','street','unit'].every(f=>mapped.includes(f)))fail('기록 시트의 열 이름을 확인하세요.')
 const existing=select.all(k),byId=new Map(existing.map(r=>[r.id,r]))
 const addresses=new Set(existing.map(r=>JSON.stringify([String(r.street||'').trim(),String(r.unit||'').trim()])))
 const seen=new Set(), updates=[],adds=[]
 for(const row of rows){
  if(row.every(v=>!String(v||'').trim()))continue
  const obj=Object.fromEntries(mapped.flatMap((f,i)=>f?[[f,String(row[i]??'')]]:[]))
  if(obj.k!==k)fail('현재 구역과 다른 기록이 있습니다.')
  const street=obj.street.trim(),unit=obj.unit.trim()
  if(street.length>300||unit.length>60)fail('주소와 호수를 확인하세요.')
  const changes={}
  for(const f of editable)if(f in obj){
   const v=['visited','met','sent'].includes(f)?dateValue(obj[f].trim()):obj[f]
   if(v.length>3000)fail('입력 내용이 너무 깁니다.')
   changes[f]=v
  }
  if(obj.id.trim()){
   const id=Number(obj.id),r=byId.get(id)
   if(!r||seen.has(id)||String(r.version)!==obj.version.trim())fail('기록이 변경되었거나 중복되었습니다. 다시 내보내세요.')
   seen.add(id)
   if(street!==String(r.street||'').trim()||unit!==String(r.unit||'').trim())fail('기존 기록의 주소와 호수는 화면에서 수정하세요.')
   const diff=Object.fromEntries(Object.entries(changes).filter(([f,v])=>v!==(r[f]??'')))
   if(Object.keys(diff).length)updates.push({id,version:r.version,changes:diff})
  }else{
   if(!canZone)fail('새 세대 추가 권한이 없습니다.')
   if(!street||!unit)fail('새 세대의 주소와 호수를 입력하세요.')
   const pair=JSON.stringify([street,unit])
   if(addresses.has(pair))fail('같은 주소와 호수가 이미 있습니다.')
   addresses.add(pair);adds.push({street,unit,changes})
  }
 }
 const p=getProgress(), next={...p.values}, seenProgress=new Set()
 for(const row of (sheets['진행상황']||[]).slice(1)){
  if(row.every(v=>!String(v||'').trim()))continue
  const [card,label,value='',version]=row
  const f=progressKeys.find(key=>labels[key]===label)
  if(card!==k||!f||seenProgress.has(f)||String(version)!==String(p.version)||value.length>100)fail('진행상황 정보를 확인하거나 다시 내보내세요.')
  seenProgress.add(f)
  const v=value===(p.values[f]||'')?value:/(Start|End)$/.test(f)?dateValue(value.trim()):value.trim()
  if(/(Start|End)$/.test(f)&&v&&!/^\d{4}-\d{2}-\d{2}$/.test(v))fail('진행상황 날짜를 확인하세요.')
  next[f]=v
 }
 const progressChanged=progressKeys.some(f=>(next[f]||'')!==(p.values[f]||''))
 if(progressChanged)for(const prefix of ['visit','invite','third'])if(next[prefix+'Start']&&next[prefix+'End']&&next[prefix+'Start']>next[prefix+'End'])fail('완료 날짜는 시작 날짜 이후여야 합니다.')
 const result={updates:updates.length,adds:adds.length,progressChanged}
 if(action==='/excelPreview')return result
 archive.exec('BEGIN IMMEDIATE');db.exec('BEGIN IMMEDIATE')
 try{
  for(const {id,version,changes} of updates){
   const entries=Object.entries(changes)
   archive.prepare('UPDATE records SET '+entries.map(([f])=>f+'=?').join(',')+' WHERE rowid=?').run(...entries.map(([,v])=>v),id)
   archive.prepare('INSERT OR REPLACE INTO revisions VALUES(?,?)').run(id,version+1)
  }
  for(const {street,unit,changes} of adds){
   const fs=[...editable,'tab']
   archive.prepare('INSERT INTO records (k,r,street,unit'+fs.map(f=>','+f).join('')+') VALUES('+Array(4+fs.length).fill('?').join(',')+')').run(k,0,street,unit,...fs.map(f=>changes[f]||''))
  }
  if(progressChanged)db.prepare('INSERT OR REPLACE INTO progress VALUES(?,?,?)').run(k,JSON.stringify(next),p.version+1)
  db.exec('COMMIT');archive.exec('COMMIT')
 }catch(e){try{db.exec('ROLLBACK')}catch{};try{archive.exec('ROLLBACK')}catch{};throw e}
 return result
}
