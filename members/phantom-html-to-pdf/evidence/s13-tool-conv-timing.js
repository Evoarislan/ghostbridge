// time N sequential conversions per strategy via the package; usage: node conv-timing.js <strategy> <N>
const strategy=process.argv[2],N=+process.argv[3]||5;
const conv=require('/home/hatch/gbtmp/s13/package/lib/conversion.js')({timeout:10000,tmpDir:'/home/hatch/gbtmp/s13/package/test/temp',portLeftBoundary:10000,portRightBoundary:15000,numberOfWorkers:2,strategy});
const phantomjs=require('phantomjs');
const ms=[];
(function next(i){ if(i>N){console.log(strategy,'cold(first)',ms[0],'ms; warm runs:',ms.slice(1).join(' '),'ms; median warm',ms.slice(1).sort((a,b)=>a-b)[Math.floor((ms.length-1)/2)]);conv.kill();return process.exit(0);}
 const t=Date.now();conv({html:'<h1>x</h1>'},(e,r)=>{ms.push(Date.now()-t);if(r&&r.stream)r.stream.destroy();if(e)console.log('ERR',e.message);next(i+1);});
})(1);
