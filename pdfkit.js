ObjC.import("PDFKit")
ObjC.import("AppKit")
function run([file,mode,arg,out]){
 const doc=$.PDFDocument.alloc.initWithURL($.NSURL.fileURLWithPath(file))
 if(!doc.pageCount) throw Error("PDF 打开失败")
 if(mode==="count")return String(doc.pageCount)
 if(mode==="page"){
 const img=doc.pageAtIndex(+arg).thumbnailOfSizeForBox($.NSMakeSize(1650,1650),0)
 const png=$.NSBitmapImageRep.imageRepWithData(img.TIFFRepresentation).representationUsingTypeProperties(4,$.NSDictionary.dictionary)
 if(!png.writeToFileAtomically(out,true))throw Error("预览生成失败")
 return
 }
 const pdf=$.PDFDocument.alloc.init
 for(const n of arg.split(','))pdf.insertPageAtIndex(doc.pageAtIndex(+n).copy,pdf.pageCount)
 if(mode==="save"){if(!pdf.writeToURL($.NSURL.fileURLWithPath(out)))throw Error('保存失败');return}
 const app=$.NSApplication.sharedApplication
 const info=$.NSPrintInfo.sharedPrintInfo
 const op=pdf.printOperationForPrintInfoScalingModeAutoRotate(info,1,true)
 if(!op)throw Error("打印初始化失败")
 if(mode==="test")return String(pdf.pageCount)
 app.setActivationPolicy(0)
 app.finishLaunching
 app.activateIgnoringOtherApps(true)
 op.showsPrintPanel=true
 op.runOperation
}
