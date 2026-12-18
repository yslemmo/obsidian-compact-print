const {Plugin,Modal,MarkdownView,MarkdownRenderer,Notice,Platform,getFrontMatterInfo}=require('obsidian')
const fs=require('fs').promises,path=require('path'),os=require('os')
const exec=require('util').promisify(require('child_process').execFile)
const remote=()=>window.require('electron').remote||window.require('@electron/remote')
const defaults={font:'默认字体',paper:'A4',orientation:'纵向',margin:'12',size:'11',line:'1.4',before:'0',after:'自动',title:false,number:true}
function pages(input,total){
 const result=new Set()
 for(const part of input.replace(/[，、]/g,',').split(',')){
  const m=part.trim().match(/^(\d+)(?:\s*[-–—]\s*(\d+))?$/)
  if(!m)return []
  const a=+m[1],b=+(m[2]||m[1])
  if(a<1||b<a||b>total)return []
  for(let i=a;i<=b;i++)result.add(i-1)
 }
 return [...result].sort((a,b)=>a-b)
}
const defaultFamily='-apple-system,"PingFang SC",sans-serif'
const follow='跟随 Obsidian'
const commonFonts=new Map([
 ['PingFang SC','苹方'],['Source Han Serif SC VF','思源宋体'],['Source Han Sans CN','思源黑体'],
 ['Zhuque Fangsong (technical preview)','朱雀仿宋'],['LXGW WenKai','霞鹜文楷'],
 ['Songti SC','宋体'],['Kaiti SC','楷体'],['LXGW WenKai Screen','霞鹜文楷屏幕版']
])
async function installedFonts(){
 const code='ObjC.import("AppKit"); JSON.stringify(ObjC.deepUnwrap($.NSFontManager.sharedFontManager.availableFontFamilies))'
 const {stdout}=await exec('/usr/bin/osascript',['-l','JavaScript','-e',code])
 return JSON.parse(stdout).filter(x=>!x.startsWith('.')).sort((a,b)=>a.localeCompare(b,'zh-CN'))
}
function printFamily(font,bodyFont){
 if(font===defaults.font)return defaultFamily
 const css=document.createElement('span').style
 css.fontFamily=font===follow?bodyFont:JSON.stringify(font)+','+defaultFamily
 return css.fontFamily&&!css.fontFamily.includes('<')?css.fontFamily:defaultFamily
}
// Explicit spacing uses padding so adjacent paragraphs cannot collapse margins.
function paragraphStyle(s){
 if(s.before==='0' && s.after==='自动')return ''
 const pt=value=>Math.min(72,Math.max(0,Number(value)||0))+'pt'
 return `p{margin:0;padding-block-start:${pt(s.before)};padding-block-end:${s.after==='自动'?'.35em':pt(s.after)}}
 li>p,td>p,th>p{padding-block:0}`
}
function style(s,bodyFont){
 const h=({A4:[297,210],A5:[210,148],Letter:[279.4,215.9]})[s.paper][+(s.orientation==='横向')]
 return `@page{size:${s.paper} ${s.orientation==='横向'?'landscape':'portrait'};margin:${s.margin}mm;
 ${s.number?'@bottom-center{content:counter(page) " / " counter(pages);font:9pt sans-serif;color:#777}':''}}
 body{margin:0;color:#202124;font:${s.size}pt/${s.line} ${printFamily(s.font,bodyFont)};overflow-wrap:anywhere;print-color-adjust:exact}
 h1,h2,h3,h4,h5,h6{break-after:avoid;margin:.75em 0 .3em;line-height:1.25}
 h1{font-size:1.65em}h2{font-size:1.38em}h3{font-size:1.15em}
 body>:first-child{margin-top:0}
 p,ul,ol,pre,blockquote,table{margin:.35em 0}ul,ol{padding-left:1.55em}li>p,li>ul,li>ol{margin:0}
 blockquote,.callout{border-left:3px solid #aaa;padding:.2em .7em;background:#f6f6f6}
 pre,code{white-space:pre-wrap;word-break:break-word;background:#f3f4f5;font-size:.92em}pre{padding:.5em}
 a{color:#285479;text-decoration:none}table{border-collapse:collapse;max-width:100%;font-size:.94em}
 td,th{padding:.2em .45em;border:1px solid #bbb}th{background:#eee}tr,img,svg{break-inside:avoid}
 img,svg{max-width:100%;max-height:${h-2*s.margin-6}mm;object-fit:contain}img{height:auto}
 .task-list-item{list-style:none}.callout-title{font-weight:bold}.callout-icon,.copy-code-button,.collapse-indicator,.heading-collapse-indicator,.list-collapse-indicator,button{display:none}
 ${paragraphStyle(s)}
 .math-block{text-align:center}hr{border:0;border-top:1px solid #bbb}`
}
class Preview extends Modal{
 constructor(plugin,view){
  super(plugin.app)
  this.plugin=plugin
  this.file=view.file
  this.name=this.file.basename
  const selection=view.contentEl.ownerDocument.getSelection()
  const reading=view.getMode()==='preview'
  this.selected=reading?(selection&&view.contentEl.contains(selection.anchorNode)?selection.toString():''):view.editor.getSelection()
  const body=view.contentEl.querySelector(reading?'.markdown-preview-view':'.cm-content')||view.contentEl
  this.bodyFont=body.ownerDocument.defaultView.getComputedStyle(body).fontFamily
  this.full=view.editor.getValue()
  this.s={...plugin.settings}
  this.seq=0;this.index=1;this.total=0;this.jobs=new Set()
 }
 onOpen(){
  this.modalEl.addClass('cp-modal')
  this.setTitle('打印预览 · '+this.name)
  const left=this.contentEl.createDiv('cp-preview'),bar=left.createDiv('cp-bar')
  const btn=(el,text,fn)=>{let b=el.createEl('button',{text});b.onclick=fn;return b}
  this.prev=btn(bar,'上一页',()=>this.go(this.index-1))
  this.page=bar.createEl('input',{type:'number',attr:{min:'1','aria-label':'预览页码'}})
  this.page.onchange=()=>this.go(+this.page.value)
  this.page.onkeydown=e=>{if(e.key==='Enter')this.page.blur()}
  this.count=bar.createSpan()
  this.next=btn(bar,'下一页',()=>this.go(this.index+1))
  const select=(el,label,choices,val,change)=>{
   const row=el.createEl('label',{cls:'cp-row'});row.createSpan({text:label})
   const sel=row.createEl('select',{cls:'dropdown'})
   choices.forEach(x=>sel.createEl('option',{text:x}))
   sel.value=val;sel.onchange=()=>change(sel.value);return sel
  }
  this.zoom=select(bar,'缩放',['整页','页宽','100%','150%','200%'],'整页',()=>this.fit())
  this.area=left.createDiv('cp-scroll')
  this.img=this.area.createEl('img',{attr:{alt:'打印页面'}})
  this.img.hidden=true
  this.resize=new ResizeObserver(()=>this.fit());this.resize.observe(this.area)
  const side=this.contentEl.createDiv('cp-side'),form=side.createDiv('cp-form')
  form.createEl('h4',{text:'打印范围'})
  const has=!!this.selected.trim()
  this.source=select(form,'内容',has?['整篇笔记','选中文字']:['整篇笔记'],has?'选中文字':'整篇笔记',()=>{this.index=1;this.update()})
  this.range=select(form,'页码',['全部页面','当前页','自定义'],'全部页面',()=>{this.custom.hidden=this.range.value!=='自定义';this.status();if(!this.custom.hidden)this.custom.focus()})
  this.custom=form.createEl('input',{type:'text',placeholder:'例如 1, 3-5, 8'})
  this.custom.hidden=true;this.custom.oninput=()=>this.status()
  form.createEl('hr');form.createEl('h4',{text:'页面设置'})
  for(const [key,label,values] of [
   ['paper','纸张',['A4','A5','Letter']],['orientation','方向',['纵向','横向']],
   ['margin','边距 (mm)',['8','10','12','15','20','25']],['size','字号 (pt)',['8','9','10','11','12','13','14','16','18']],
   ['font','字体',[defaults.font,follow]],['line','行距',['1.15','1.25','1.4','1.5','1.75','2']]])
  {
   const field=select(form,label,values,this.s[key],v=>{this.s[key]=v;this.update()})
   if(key!=='font')continue
   field.classList.add('cp-font')
   field.options[1].title=this.bodyFont
   const seen=new Set(values)
   const add=(el,name)=>{
    if(seen.has(name))return
    seen.add(name)
    el.createEl('option',{text:commonFonts.get(name)||name,value:name,attr:{value:name,title:name}})
   }
   if(!seen.has(this.s.font))add(field,this.s.font)
   field.value=this.s.font
   this.plugin.fonts??=installedFonts().catch(()=>[...commonFonts.keys()])
   this.plugin.fonts.then(names=>{
    if(!field.isConnected)return
    const top=field.createEl('optgroup',{attr:{label:'常用中文字体'}})
    for(const name of commonFonts.keys())if(names.includes(name))add(top,name)
    const all=field.createEl('optgroup',{attr:{label:'其他本机字体'}})
    names.forEach(name=>add(all,name))
    field.value=this.s.font
   })
  }
  form.createEl('h4',{text:'段落间距'})
  for(const [key,label] of [['before','段前 (pt)'],['after','段后 (pt)']]){
   const row=form.createEl('label',{cls:'cp-row'})
   row.createSpan({text:label})
   const input=row.createEl('input',{type:'number',attr:{min:'0',max:'72',step:'0.5',placeholder:key==='after'?'自动':'0'}})
   input.value=this.s[key]==='自动'?'':this.s[key]
   input.oninput=()=>{
    if(input.validity.badInput)return
    const value=input.value===''?defaults[key]:String(Math.max(0,Math.min(72,input.valueAsNumber)))
    if(value!==this.s[key]){this.s[key]=value;this.update()}
   }
   input.onblur=()=>{input.value=this.s[key]==='自动'?'':this.s[key]}
  }
  form.createDiv({cls:'cp-hint',text:'段后留空沿用默认间距。两项填 0 最紧凑。'})
  for(const [key,label] of [['title','显示笔记标题'],['number','显示页码']]){
   const row=form.createEl('label',{cls:'cp-row'});row.createSpan({text:label})
   const c=row.createEl('input',{type:'checkbox'});c.checked=this.s[key]
   c.onchange=()=>{this.s[key]=c.checked;this.update()}
  }
  const bottom=side.createDiv('cp-bottom')
  this.msg=bottom.createDiv('cp-status')
  const actions=bottom.createDiv('cp-actions')
  this.save=btn(actions,'导出 PDF',()=>this.output('save'))
  this.print=btn(actions,'打印…',()=>this.output('print'));this.print.addClass('mod-cta')
  this.update()
 }
 track(p){this.jobs.add(p);p.finally(()=>this.jobs.delete(p)).catch(()=>{});return p}
 kit(...args){return exec('/usr/bin/osascript',['-l','JavaScript',this.plugin.kit,...args.map(String)])}
 chosen(){
  if(!this.total)return []
  if(this.range.value==='当前页')return [this.index-1]
  return pages(this.custom.hidden?'1-'+this.total:this.custom.value,this.total)
 }
 status(){
  const n=this.chosen().length
  this.msg.setText(this.busy?'正在处理…':this.error||(!this.total?'正在分页…':n?'共 '+this.total+' 页 · 已选 '+n+' 页':'请输入 1 至 '+this.total+' 之间的页码或范围'))
  this.print.disabled=this.save.disabled=!n||!!this.busy
  this.prev.disabled=this.index<=1||!this.total;this.next.disabled=this.index>=this.total
  this.page.disabled=!this.total;this.page.value=this.index;this.count.setText('/ '+(this.total||'–'))
 }
 fit(){
  const w=this.area.clientWidth-36,h=this.area.clientHeight-36,i=this.img
  if(!i.naturalWidth)return
  const mm={A4:[210,297],A5:[148,210],Letter:[215.9,279.4]}[this.s.paper][+(this.s.orientation==='横向')]
  i.style.width=Math.max(1,this.zoom.value==='整页'?Math.min(w,h*i.naturalWidth/i.naturalHeight):this.zoom.value==='页宽'?w:mm*96/25.4*parseInt(this.zoom.value)/100)+'px'
 }
 update(){
  clearTimeout(this.timer);const seq=++this.seq
  this.total=0;this.error='';this.img.hidden=true;this.status()
  this.timer=setTimeout(()=>this.track(this.build(seq).catch(e=>{if(seq===this.seq){this.error='预览失败 · '+e.message;this.status()}})),220)
 }
 async build(seq){
  const s={...this.s},doc=this.contentEl.ownerDocument
  this.tmpPromise??=fs.mkdtemp(path.join(os.tmpdir(),'compact-print-'))
  const dir=await this.tmpPromise
  if(seq!==this.seq)return
  const host=doc.body.createDiv('cp-source markdown-rendered')
  let win
  try{
   if(s.title)host.createEl('h1',{text:this.name})
   const body=host.createDiv()
   const raw=this.source.value==='选中文字'?this.selected:this.full.slice(getFrontMatterInfo(this.full).contentStart)
   await MarkdownRenderer.render(this.app,raw,body,this.file.path,this.plugin)
   await new Promise(r=>setTimeout(r,180))
   if(seq!==this.seq)return
   await Promise.all([...host.querySelectorAll('img')].map(async img=>{
    const src=img.getAttribute('src')||img.closest('.internal-embed')?.getAttribute('src')
    if(!src||src.startsWith('data:'))return
    try{
     const f=this.app.metadataCache.getFirstLinkpathDest(src,this.file.path)
     const blob=f?new Blob([await this.app.vault.readBinary(f)],{type:'image/'+(f.extension==='svg'?'svg+xml':f.extension)}):await (await fetch(src,{signal:AbortSignal.timeout(5000)})).blob()
     img.src=await new Promise((ok,fail)=>{let r=new FileReader();r.onload=()=>ok(r.result);r.onerror=fail;r.readAsDataURL(blob)})
    }catch{img.replaceWith(doc.createTextNode(img.alt||'[图片未加载]'))}
   }))
   host.querySelectorAll('script,iframe,object,embed,style,link,meta,base,video,audio,form,button').forEach(x=>x.remove())
   const html=path.join(dir,seq+'.html'),pdf=path.join(dir,seq+'.pdf')
   await fs.writeFile(html,`<!doctype html><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; img-src data:"><style>${style(s,this.bodyFont)}</style><body>${host.innerHTML}</body>`)
   if(seq!==this.seq)return
   win=new (remote().BrowserWindow)({show:false,webPreferences:{sandbox:true,nodeIntegration:false,contextIsolation:true}})
   await win.loadURL(require('url').pathToFileURL(html).href)
   await win.webContents.executeJavaScript('document.fonts.ready.then(()=>true)')
   const data=await win.webContents.printToPDF({printBackground:true,preferCSSPageSize:true})
   await fs.writeFile(pdf,data)
   const total=Number((await this.kit(pdf,'count')).stdout)
   if(seq!==this.seq)return
   this.pdf=pdf;this.total=total;this.page.max=total;this.go(this.index)
  }finally{host.remove();if(win&&!win.isDestroyed())win.destroy()}
 }
 go(n){
  if(!this.total)return
  this.index=Math.min(this.total,Math.max(1,Math.floor(n)||1))
  this.status()
  const pdf=this.pdf,page=this.index,png=pdf+'-'+page+'.png'
  this.img.hidden=true
  this.track((async()=>{
   try{await fs.access(png)}catch{await this.kit(pdf,'page',page-1,png)}
   const data=await fs.readFile(png)
   if(this.pdf!==pdf||page!==this.index||!this.total)return
   this.img.onload=()=>{this.fit();this.area.scrollTop=0}
   this.img.src='data:image/png;base64,'+data.toString('base64');this.img.hidden=false
  })().catch(e=>new Notice('页面预览失败 '+e.message)))
 }
 async output(mode){
  const list=this.chosen(),pdf=this.pdf
  if(this.busy||!list.length)return
  this.busy=true;this.status()
  await this.track((async()=>{
   let out=''
   if(mode==='save'){
    const r=await remote().dialog.showSaveDialog({defaultPath:this.name+'.pdf',filters:[{name:'PDF',extensions:['pdf']}]})
    if(r.canceled)return
    out=r.filePath
   }
   await this.kit(pdf,mode,list.join(','),out)
   if(out)new Notice('已导出 '+list.length+' 页 PDF')
  })().catch(e=>new Notice('输出失败 '+e.message)).finally(()=>{this.busy=false;this.status()}))
 }
 onClose(){
  clearTimeout(this.timer);this.seq++;this.total=0;this.resize.disconnect()
  this.plugin.settings={...this.s};this.plugin.saveData(this.s)
  Promise.allSettled([...this.jobs]).then(async()=>{if(this.tmpPromise)await fs.rm(await this.tmpPromise,{recursive:true,force:true})}).catch(console.error)
 }
}
module.exports=class extends Plugin{
 async onload(){
  if(!Platform.isMacOS)return
  this.settings={...defaults,...await this.loadData()}
  this.kit=path.join(this.app.vault.adapter.getBasePath(),this.manifest.dir,'pdfkit.js')
  const show=(view=this.app.workspace.getActiveViewOfType(MarkdownView))=>{
   if(!view?.file)return new Notice('请先打开一篇 Markdown 笔记')
   new Preview(this,view).open()
  }
  this.addCommand({id:'preview',name:'打印预览 / 导出 PDF',hotkeys:[{modifiers:['Ctrl'],key:'p'}],callback:()=>show()})
  this.addRibbonIcon('printer','打印预览 / 导出 PDF',()=>show())
  for(const event of ['editor-menu','file-menu'])this.registerEvent(this.app.workspace.on(event,(menu,arg,ctx)=>{
   const view=this.app.workspace.getActiveViewOfType(MarkdownView)
   if(!view||event==='file-menu'&&arg!==view.file)return
   menu.addItem(item=>item.setTitle('打印预览 / 导出 PDF').setIcon('printer').onClick(()=>show(view)))
  }))
 }
}
