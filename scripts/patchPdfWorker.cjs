'use strict';

function replaceUnique(source, target, replacement, label) {
  const first = source.indexOf(target);
  if (first < 0) {
    throw new Error(`[patchPdfWorker] Anchor "${label}" not found in pdf.worker bundle.`);
  }
  const second = source.indexOf(target, first + target.length);
  if (second >= 0) {
    throw new Error(`[patchPdfWorker] Anchor "${label}" matched multiple times in pdf.worker bundle.`);
  }
  return source.slice(0, first) + replacement + source.slice(first + target.length);
}

// Fast-path for full 65,535-glyph CJK OpenType/CFF CIDFonts inside pdf.worker.min.mjs:
// skips redundant JS charstring bytecode parsing and CFF re-compilation when
// duplicateFirstGlyph() is a guaranteed no-op and exact hmtx widths already exist.
function patchPdfWorkerSource(source) {
  let out = source;

  out = replaceUnique(
    out,
    'try{f=new CFFParser(new Stream(i["CFF "].data),n,!0).parse()}catch{warn("Failed to parse font "+n.loadedName)}if("OTTO"===r.version&&(!n.composite||"FontFile3"===n.fontFileN&&f?.isCIDFont)||!i.head||!i.hhea||!i.maxp||!i.post)return this.convert(e,new CFFFont(new Stream(i["CFF "].data),n),n);',
    'const __maxpCount=i.maxp&&i.maxp.length>=6?i.maxp.data[4]<<8|i.maxp.data[5]:0,__skipCompositeCff="OTTO"===r.version&&n.composite&&"FontFile3"!==n.fontFileN&&i.head&&i.hhea&&i.maxp&&i.post&&__maxpCount>=65535;if(!__skipCompositeCff){try{f=new CFFParser(new Stream(i["CFF "].data),n,!0).parse()}catch{warn("Failed to parse font "+n.loadedName)}}if("OTTO"===r.version&&(!n.composite||"FontFile3"===n.fontFileN&&f?.isCIDFont)||!i.head||!i.hhea||!i.maxp||!i.post){if(i.hmtx?.data)n._rawHmtx=i.hmtx.data;return this.convert(e,new CFFFont(new Stream(i["CFF "].data),n),n)}',
    'checkAndRepair composite CFF fast-path',
  );

  out = replaceUnique(
    out,
    'const w=this.parseCharStrings({charStrings:c,localSubrIndex:l.privateDict.subrsIndex,globalSubrIndex:i.obj,fdSelect:t.fdSelect,fdArray:t.fdArray,privateDict:l.privateDict});',
    'const w=t.isCIDFont&&c.count>=65535?{charStrings:c,seacs:[],widths:[]}:this.parseCharStrings({charStrings:c,localSubrIndex:l.privateDict.subrsIndex,globalSubrIndex:i.obj,fdSelect:t.fdSelect,fdArray:t.fdArray,privateDict:l.privateDict});',
    'CFFParser.parse skip 65535-glyph charstring VM',
  );

  out = replaceUnique(
    out,
    'this.cff.duplicateFirstGlyph();const a=new CFFCompiler(this.cff);this.seacs=this.cff.seacs;try{this.data=a.compile()}catch(n){',
    'const __rawCid=this.cff.isCIDFont&&this.cff.charStringCount>=65535;if(!__rawCid)this.cff.duplicateFirstGlyph();const a=__rawCid?null:new CFFCompiler(this.cff);this.seacs=this.cff.seacs;try{this.data=__rawCid?(e.reset(),e.getBytes()):a.compile()}catch(n){',
    'CFFFont skip CFFCompiler for full CIDFont',
  );

  out = replaceUnique(
    out,
    'u.addTable("hmtx",function fontTableHmtx(){const e=t.charstrings,n=t.cff?.widths??null,a=new DataBuilder({exactLength:4*f});a.skip(4);for(let t=1,s=f;t<s;t++){let s=0;e?s=e[t-1].width||0:n&&(s=Math.ceil(n[t]||0));a.setInt16(s);a.skip(2)}return a.data}());',
    'u.addTable("hmtx",function fontTableHmtx(){const e=t.charstrings,n=t.cff?.widths??null,r=t.properties?._rawHmtx??null,a=new DataBuilder({exactLength:4*f});if(!e&&(!n||!n.length)&&r&&r.length>=4){const m=Math.min(a.data.length,r.length);a.data.set(r.subarray(0,m),0);if(m<a.data.length){const lw=r[m-4]<<8|r[m-3];for(let p=m;p+3<a.data.length;p+=4){a.data[p]=lw>>8&255;a.data[p+1]=lw&255}}return a.data}a.skip(4);for(let t=1,s=f;t<s;t++){let s=0;e?s=e[t-1].width||0:n&&(s=Math.ceil(n[t]||0));a.setInt16(s);a.skip(2)}return a.data}());',
    'fontTableHmtx preserve raw _rawHmtx',
  );

  return out;
}

module.exports = { patchPdfWorkerSource };
