// Browser-only sample data. No network requests or authentication.
const DEMO=true
const demoKey='ptru-pages-example-v1'
function demoSeed(){
 const cards=[
  {id:1,kind:'회중',region:'둔포',num:1,status:'미완료'},
  {id:2,kind:'회중',region:'둔포',num:2,status:'미등록'},
  {id:3,kind:'집단',region:'성환',num:1,status:'진행 중'}
 ]
 let id=0
 const rows=cards.flatMap(c=>Array.from({length:6},(_,i)=>({
  id:++id,k:c.region+':'+c.num,version:0,street:'예시 주소 '+(i<3?'1':'2'),
  unit:String(101+(i%3)*100),language:'Корейский',outcome:i%3===0?'Застали/만남':'',
  gender:['Мужчина/남자','Женщина/여자','Семья/가족'][i%3],
  visited:'',met:'',hour:'',memo:'',sent:'',publication:'',reply:'',shop:false
 })))
 return {cards,rows,progress:{},versions:{},nextId:id+1,removed:[],modes:{}}
}
function demoApi(path,b={}){
 let db
 try{db=JSON.parse(localStorage.getItem(demoKey)||'null')||demoSeed()}catch{db=demoSeed()}
 const save=()=>{try{localStorage.setItem(demoKey,JSON.stringify(db))}catch{throw Error('브라우저 저장 공간을 확인하세요.')}}
 const k=b.k||'',active=db.rows.filter(r=>!db.removed.includes(r.id))
 const row=id=>{const r=db.rows.find(r=>r.id===Number(id));if(!r)throw Error('기록을 찾을 수 없습니다.');return r}
 if(path==='state')return {setup:false,u:{id:1,name:'체험 사용자',role:'관리자'},links:{}}
 if(path==='cards')return db.cards.map(c=>{
  const rs=active.filter(r=>r.k===c.region+':'+c.num)
  return {...c,sheet:'#',stamp:'',total:rs.length,visited:rs.filter(r=>r.outcome).length}
 })
 if(path==='records'){
  if(b.image!==undefined)throw Error('예시 지도만 제공됩니다.')
  const rows=active.filter(r=>(!k||r.k===k)&&(!b.q||Object.values(r).join(' ').toLowerCase().includes(String(b.q).toLowerCase())))
  return {rows:k?rows:rows.slice((b.page||0)*100,((b.page||0)+1)*100),total:rows.length,
   summary:db.cards.map(c=>({k:c.region+':'+c.num,letter:0})),progress:db.progress[k]||{},
   progressVersion:db.versions[k]||0,hasMap:false,canMoveAddress:true,canZone:true,canDelete:true,canMove:true,
   addressModes:db.modes[k]||[],deleted:db.rows.filter(r=>r.k===k&&db.removed.includes(r.id)),order:db.order?.[k]||[]}
 }
 if(path==='recordSave'){
  const r=row(b.id)
  if(r.version!==b.version)throw Error('기록을 새로고침하세요.')
  for(const [f,v] of Object.entries(b.changes||{}))if(['language','outcome','gender','visited','met','hour','memo','sent','publication','reply'].includes(f))r[f]=String(v)
  r.version++;save();return {version:r.version}
 }
 if(path==='progress'){
  if((db.versions[k]||0)!==b.version)throw Error('진행상황을 새로고침하세요.')
  db.progress[k]=b.values;db.versions[k]=(db.versions[k]||0)+1;save();return {version:db.versions[k]}
 }
 if(path==='save'){
  const c=db.cards.find(c=>c.id===Number(b.id));if(!c)throw Error('카드를 확인하세요.')
  c.status=b.status;save();return {}
 }
 if(path==='addAddress'){
  if(!b.street?.trim()||!b.unit?.trim()||active.some(r=>r.k===k&&r.street===b.street.trim()&&r.unit===b.unit.trim()))throw Error('주소와 호수를 확인하세요.')
  db.rows.push({...demoSeed().rows[0],id:db.nextId++,k,street:b.street.trim(),unit:b.unit.trim(),language:'',outcome:'',gender:'',version:0})
  save();return {}
 }
 if(path==='renameUnit'){row(b.id).unit=String(b.next);save();return {}}
 if(path==='renameAddress'){for(const r of db.rows)if(r.k===k&&r.street===b.street)r.street=String(b.next);save();return {}}
 if(path==='shop'){row(b.id).shop=!!b.shop;save();return {}}
 if(path==='removeUnit'||path==='bulkRemove'){
  const ids=path==='bulkRemove'?b.ids:[b.id];ids.forEach(row)
  db.removed=[...new Set([...db.removed,...ids])];save();return {}
 }
 if(path==='restoreUnit'){db.removed=db.removed.filter(id=>id!==b.id);save();return {}}
 if(path==='addressMode'){
  const modes=db.modes[k]||[];db.modes[k]=[...modes.filter(m=>m.street!==b.street),{street:b.street,letter:Number(b.letter)}];save();return {}
 }
 if(path==='moveUnit'){
  const r=row(b.id),peers=active.filter(x=>x.k===k&&x.street===r.street),other=peers[peers.indexOf(r)+b.direction]
  if(other){const a=db.rows.indexOf(r),z=db.rows.indexOf(other);[db.rows[a],db.rows[z]]=[db.rows[z],db.rows[a]];save()}return {}
 }
 if(path==='moveAddress'){
  const addresses=[...new Set(active.filter(r=>r.k===k).map(r=>r.street))].sort()
  const order=db.order?.[k]||addresses,i=order.indexOf(b.street),j=i+b.direction
  if(i>=0&&j>=0&&j<order.length){[order[i],order[j]]=[order[j],order[i]];db.order={...db.order,[k]:order};save()}
  return {}
 }
 throw Error('체험판에서 지원하지 않는 기능입니다.')
}
