export const uploadPage = String.raw`<!doctype html>
<html lang="zh-CN"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="referrer" content="no-referrer">
<title>映屿 · 无线传输</title>
<style>
*{box-sizing:border-box}body{margin:0;background:#0b111b;color:#f1f7ff;font:15px/1.65 system-ui,"PingFang SC",sans-serif}main{max-width:840px;padding:45px 24px;margin:auto}header,footer,.row,.actions{display:flex;align-items:center;gap:12px}header b{font-size:21px;letter-spacing:2px}header span{margin-left:auto;color:#63e3cb;font-size:13px}
h1{font-size:clamp(25px,4vw,36px);margin:54px 0 5px;letter-spacing:-1px}p,footer,small{color:#94a5bc;margin:0}section{margin:30px 0;padding:52px 16px;background:#121e2d;border:1.5px dashed #435c71;border-radius:24px;text-align:center}section.active{border-color:#51e6c4;background:#103431}h2{font-size:19px;margin:16px 0 5px}button{font:inherit;font-weight:600;color:#0a2524;background:#6be9cd;border:0;border-radius:12px;padding:11px 24px;cursor:pointer}button+button,.row button{background:#243548;color:#f3f8fe}button:hover{filter:brightness(1.12)}.actions{justify-content:center;flex-wrap:wrap;margin:24px 0 0}.row{border-top:1px solid #24303f;padding:16px 0}.grow{flex:1;min-width:0;overflow-wrap:anywhere}.row button{font-size:13px;padding:6px 12px}progress{width:100%;height:6px;accent-color:#68e8ca;display:block;margin-top:8px}.bad{color:#ff9d99}.ok{color:#63e3cb}footer{font-size:13px;margin:30px 0}svg{vertical-align:middle}#summary{color:#bbcadb;margin-bottom:12px}
</style></head>
<body><main><header><svg width="36" height="36" viewBox="0 0 36 36"><path d="M8 4Q8 0 12 2L33 15Q37 18 33 21L12 34Q8 36 8 32Z" fill="#64e6c7"/><path d="M1 26Q9 26 16 18T33 21L12 34Q5 37 1 26" fill="#588bff"/><circle cx="14" cy="11" r="3" fill="#ffe6a8"/></svg><b>映屿</b><span>● &nbsp; 局域网直传</span></header>
<h1>传到手机</h1><p>请保持手机上的接收页面打开，传完即可在视频库播放。</p>
<section id="drop"><svg width="56" height="56" viewBox="0 0 48 48" fill="none" stroke="#69e8ce" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"><path d="M24 32V6m-9 9 9-9 9 9M6 28v8q0 6 6 6h24q6 0 6-6v-8"/></svg>
<h2>拖放视频到这里</h2><p>传输 M3U8 时，请选择包含清单和分片的完整文件夹。</p>
<div class="actions"><button id="pick">选择文件</button><button id="dir">选择文件夹</button></div>
<input hidden type="file" multiple id="files"><input hidden type="file" webkitdirectory multiple id="folder"></section>
<div id="summary" role="status"></div><div id="queue"></div><footer>文件直接保存到手机，不经过云端。同名文件会跳过，原文件会保留。</footer></main>
<script>
const $=id=>document.getElementById(id), queue=[];let busy=false,total=0,done=0,failed=0,skipped=0
function summary(){$('summary').textContent='共 '+total+' 个文件　已完成 '+done+'　跳过 '+skipped+'　失败 '+failed}
function add(files){
 for(const file of files){if(!file.size)continue;const path=file.webkitRelativePath||file.name
 queue.push({file,path});total++}
 summary();next()
}
function next(){
 if(busy||!queue.length)return;busy=true
 const {file,path}=queue.shift(),row=document.createElement('div');row.className='row'
 row.innerHTML='<div class="grow"><b></b><progress max="100" value="0"></progress></div><small></small><button>取消</button>'
 row.querySelector('b').textContent=path
 const label=row.querySelector('small'),button=row.querySelector('button'),bar=row.querySelector('progress')
 $('queue').prepend(row)
 if($('queue').children.length>80)$('queue').lastElementChild.remove()
 const xhr=new XMLHttpRequest()
 xhr.open('PUT','upload');xhr.setRequestHeader('X-File-Name',encodeURIComponent(path))
 xhr.upload.onprogress=e=>{if(e.lengthComputable){bar.value=e.loaded/e.total*100;label.textContent=Math.floor(bar.value)+'%'}}
 button.onclick=()=>xhr.abort()
 xhr.onloadend=()=>{busy=false;button.remove()
 if(xhr.status===201){bar.value=100;label.textContent='已传入';label.className='ok';done++}
 else if(xhr.status===409||xhr.status===415){label.textContent=xhr.status===409?'已存在':'不支持此文件';skipped++}
 else{label.className='bad';label.textContent=xhr.status===507?'手机空间不足':'未完成，请检查连接';failed++
 if(!xhr.status && queue.length){const resume=document.createElement('button');resume.textContent='继续队列';resume.onclick=()=>{resume.remove();next()};row.append(resume);summary();return}}
 summary();next()}
 xhr.send(file)
}
$('pick').onclick=()=>$('files').click();$('dir').onclick=()=>$('folder').click()
for(const id of ['files','folder'])$(id).onchange=e=>{add(e.target.files);e.target.value=''}
const drop=$('drop')
drop.ondragover=e=>{e.preventDefault();drop.classList.add('active')}
drop.ondragleave=()=>drop.classList.remove('active')
drop.ondrop=e=>{e.preventDefault();drop.classList.remove('active');add(e.dataTransfer.files)}
</script></body></html>`;
