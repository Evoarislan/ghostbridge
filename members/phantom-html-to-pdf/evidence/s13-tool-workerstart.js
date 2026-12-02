// time from spawn of a phantom-server worker (shim) to its web server port accepting connections.
const {spawn}=require('child_process'),net=require('net');
const N=+process.argv[2]||4,par=+process.argv[3]||1;
const shim='/home/hatch/workspace/ghostbridge/bin/phantomjs',script='/home/hatch/gbtmp/s13/package/lib/scripts/serverScript.js';
function one(port){return new Promise(res=>{const t=Date.now();
 const c=spawn(shim,['--ignore-ssl-errors=yes','--web-security=false','--ssl-protocol=any',script],{env:Object.assign({},process.env,{PHANTOM_WORKER_HOST:'127.0.0.1',PHANTOM_WORKER_PORT:port}),stdio:'ignore'});
 (function poll(){const s=net.connect(port,'127.0.0.1');s.once('connect',()=>{s.destroy();res({ms:Date.now()-t,c})});s.once('error',()=>setTimeout(poll,20));})();});}
(async()=>{const out=[];let port=21000;
 for(let i=0;i<N;i++){const rs=await Promise.all(Array.from({length:par},()=>one(port++)));out.push(rs.map(r=>r.ms).join('/'));rs.forEach(r=>r.c.kill());await new Promise(r=>setTimeout(r,700));}
 console.log('parallel='+par,'worker start ms per round:',out.join('  '));process.exit(0);})();
