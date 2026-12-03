var server = require('webserver').create();
server.listen(8095, function (rq, rs) { var m=/^\/(\d+)$/.exec(rq.url); rs.statusCode = m?parseInt(m[1],10):404; rs.write(""); rs.close(); });
var codes=[310,414,204,304,500]; var i=0;
var page = require('webpage').create();
var log=[];
page.onResourceReceived=function(r){ if(r.stage==='end') log.push('recv '+r.url+' '+r.status); };
page.onResourceError=function(e){ log.push('reserr '+e.url+' '+e.errorCode+' '+e.errorString); };
page.onLoadFinished=function(s){ log.push('loadFinished '+s); };
function next(){ if(i>=codes.length){ console.log(log.join('\n')); phantom.exit(0);} var c=codes[i++]; log.push('--open '+c);
 page.open('http://localhost:8095/'+c, function(st){ log.push('cb '+c+' '+st); setTimeout(next,300); }); }
next();
