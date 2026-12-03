var s=require('system'); console.log('env.PATH', typeof s.env.PATH, 'keys', Object.keys(s.env).length);
var p=require('webpage').create(); console.log('url before', JSON.stringify(p.url));
p.open('file://'+require('fs').workingDirectory+'/page.html',function(st){console.log('status',st,'url',JSON.stringify(p.url));phantom.exit(0);});
