// A phantom-server worker's browser must live exactly as long as the worker.
// GB_WARM_IDLE_MS is set to 500 ms by the caller. One worker; convert; sit idle 4 s (8x the idle limit); convert again;
// kill the worker; the warm daemon and Chromium must be gone within ~2 s while this (scope) process is still alive.
const {execSync}=require('child_process');
const conv=require('/home/hatch/gbtmp/s13/package/lib/conversion.js')({timeout:10000,tmpDir:'/home/hatch/gbtmp/s13/package/test/temp',portLeftBoundary:10000,portRightBoundary:15000,numberOfWorkers:1,strategy:'phantom-server'});
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
const cnt=()=>({daemon:+execSync("ps -eo args | grep -c '[g]b-warm.js --daemon' || true").toString().trim(),chrome:+execSync("ps -eo args | grep -c '[.]gb/chromium' || true").toString().trim()});
const run=(h)=>new Promise(r=>conv({html:h},(e,res)=>{if(res&&res.stream)res.stream.destroy();r(e?'ERR '+e.message:'ok '+res.numberOfPages+' page')}));
(async()=>{
 const T=Date.now(),t=()=>((Date.now()-T)/1000).toFixed(1)+'s';
 console.log(t(),'conversion 1:',await run('<h1>one</h1>'),JSON.stringify(cnt()));
 await sleep(4000);
 console.log(t(),'after 4 s idle (limit 0.5 s), worker alive, counts',JSON.stringify(cnt()));
 console.log(t(),'conversion 2:',await run('<h1>two</h1>'));
 conv.kill();console.log(t(),'worker killed');
 for(let i=0;i<6;i++){await sleep(500);console.log(t(),'counts',JSON.stringify(cnt()));}
 process.exit(0);
})();
