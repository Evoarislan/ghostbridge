const fs=require('fs');const LOG=process.env.GB_TRACE_LOG||'/home/hatch/gbtmp/s13/trace.log';
const L=(m)=>fs.appendFileSync(LOG,new Date().toISOString().slice(11,23)+' MOCHA '+m+'\n');
const Spec=require('/home/hatch/gbtmp/s13/package/node_modules/mocha/lib/reporters/spec');
function R(runner){Spec.call(this,runner);
 runner.on('test',t=>L('BEGIN '+t.fullTitle()));
 runner.on('pass',t=>L('pass '+t.duration+'ms '+t.title));
 runner.on('fail',(t,e)=>L('FAIL '+t.title+' :: '+String(e&&e.message).slice(0,90)));}
R.prototype=Object.create(Spec.prototype);module.exports=R;
