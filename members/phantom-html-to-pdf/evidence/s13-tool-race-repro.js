// pure Node (no GhostBridge): the member suite's pattern. createReadStream in a callback, "done()" -> next test's
// beforeEach unlinks the file in a setImmediate. Counts ENOENT stream errors. argv: iterations, eager(0/1)
const fs=require('fs'),path=require('path'),os=require('os');
const N=+process.argv[2]||300,eager=process.argv[3]==='1';
const dir=fs.mkdtempSync(path.join(os.tmpdir(),'race-'));
if(eager){const o=fs.createReadStream;fs.createReadStream=function(p,opts){let fd;try{fd=fs.openSync(p,'r')}catch(e){return o.apply(this,arguments)}return o.call(this,p,Object.assign({},opts,{fd}))}}
let i=0,err=0;
(function next(){ if(i++>=N){console.log('iterations',N,'ENOENT',err,'eager',eager);fs.rmSync(dir,{recursive:true});return}
 const f=path.join(dir,'f'+i+'.pdf');fs.writeFileSync(f,'x');
 setImmediate(()=>{ // the "HTTP response end" callback
   const s=fs.createReadStream(f);let settled=false;
   s.on('error',e=>{if(e.code==='ENOENT')err++});s.on('open',()=>{});
   // done() -> mocha reporter work (~1 ms sync) -> setImmediate -> beforeEach rmDir
   const t=process.hrtime.bigint();while(process.hrtime.bigint()-t<1000000n);
   setImmediate(()=>{try{fs.unlinkSync(f)}catch{} setTimeout(next,2)});
 });
})();
