const{test}=require('node:test');const assert=require('node:assert/strict');const{dom,hooks,ui}=require('./helpers/product-motion.cjs');
function panel(){const d=dom(),h=hooks(),u=ui(d,h),node=new d.El(),origin=new d.El('button');let value;const render=(open,reduced=false,axis='scale',initial=true)=>value=h.render(()=>u.usePanelMotion(open,reduced,'.975',()=>origin,axis,{enter:'--motion-overlay',exit:'--motion-exit',initial}),p=>{p.ref.current=p.present?node:null;});return{...d,h,u,node,origin,render,get value(){return value;}};}
test('panel uses outward scale and real exit presence, restoring focus and preventing exit hits',async()=>{const f=panel();f.render(true);assert.equal(f.animations.length,1);assert.equal(f.animations[0].frames.length,3);assert.equal(f.animations[0].frames[0].transform,'translateY(5px) scale(.972)');assert.equal(f.animations[0].frames[1].transform,'translateY(-1px) scale(1.005)');assert.equal(f.animations[0].frames[2].transform,'translateY(0) scale(1)');f.doc.activeElement=f.node;f.render(false);assert.equal(f.value.present,true);assert.equal(f.node.inert,true);assert.equal(f.node.style.pointerEvents,'none');assert.equal(f.doc.activeElement,f.origin);f.animations.at(-1).finish();await Promise.resolve();f.render(false);assert.equal(f.value.present,false);f.h.unmount();});
test('rapid panel close and reopen continues visible scale; old completion cannot unmount successor',async()=>{const f=panel();f.render(true);f.node.computedTransform='matrix(1.004,0,0,1.004,0,0)';f.node.computedOpacity='.6';f.render(false);const closing=f.animations.at(-1);f.node.computedTransform='matrix(.99,0,0,.99,0,0)';f.render(true);const next=f.animations.at(-1);assert.equal(next.frames[0].transform,'matrix(.99,0,0,.99,0,0)');closing.finish();await Promise.resolve();f.render(true);assert.equal(f.value.present,true);assert.equal(f.node.inert,false);assert.equal(next.playState,'running');f.h.unmount();assert.equal(next.playState,'idle');});
test('reduced motion cancels active panel and removes a closing panel immediately without replay',()=>{const f=panel();f.render(true);const a=f.animations[0];f.render(true,true);assert.equal(a.playState,'idle');f.render(false,true);assert.equal(f.value.present,false);const count=f.animations.length;f.render(false,false);assert.equal(f.animations.length,count);f.h.unmount();});
test('opacity backdrop shares presence but never moves; unavailable animation falls back to immediate close',()=>{const f=panel();f.render(true,false,'opacity');assert.ok(f.animations[0].frames.every(k=>k.transform==='none'));f.node.animate=()=>{throw Error('unsupported');};f.render(false,false,'opacity');assert.equal(f.value.present,false);f.h.unmount();});
test('accepted controls pulse glyph only, rapid repeats cancel old pulse, page switch and drag clean up',async()=>{const d=dom(),h=hooks(),u=ui(d,h),root=new d.El(),button=new d.El('button'),glyph=new d.El('svg');root.append(button);button.append(glyph);button.queryResult=glyph;const host={current:root};const render=(reduced=false,page='A')=>h.render(()=>u.useControlFeedback(host,reduced,page));render();root.fire('click',{target:glyph});assert.equal(d.animations.length,1);assert.equal(d.animations[0].node,glyph);assert.equal(button.current.length,0);glyph.computedTransform='matrix(1.03,0,0,1.03,0,0)';root.fire('click',{target:glyph});assert.equal(d.animations[0].playState,'idle');assert.equal(d.animations[1].frames[0].transform,glyph.computedTransform);root.fire('dragstart');assert.equal(d.animations[1].playState,'idle');root.fire('click',{target:glyph});render(false,'B');assert.equal(d.animations[2].playState,'idle');button.disabled=true;root.fire('click',{target:glyph});assert.equal(d.animations.length,3);h.unmount();await Promise.resolve();});
test('system reduction cancels running feedback immediately; disabled or reduced controls never start',()=>{const d=dom(),h=hooks(),u=ui(d,h),root=new d.El(),button=new d.El('button'),glyph=new d.El('svg');root.append(button);button.queryResult=glyph;const ref={current:root};h.render(()=>u.useControlFeedback(ref,false,'A'));root.fire('click',{target:button});d.media.matches=true;d.media.fire('change');assert.equal(d.animations[0].playState,'idle');root.fire('click',{target:button});assert.equal(d.animations.length,1);h.render(()=>u.useControlFeedback(ref,true,'A'));root.fire('click',{target:button});assert.equal(d.animations.length,1);h.unmount();});

test('actual directory loader clears refresh motion and rejects a late old refresh after a newer navigation',async()=>{
 const fs=require('node:fs'),path=require('node:path'),vm=require('node:vm'),{stripTypeScriptTypes}=require('node:module');const { rememberRootDirectory, resolveRootDirectory }=require('../src/workspace/folderRoots.cjs');const source=fs.readFileSync(path.join(__dirname,'../src/main.tsx'),'utf8');const start=source.indexOf('const loadDirectory = useCallback(')+'const loadDirectory = useCallback('.length,end=source.indexOf('}, []);',start)+1;assert.ok(start>0&&end>start);const calls=[];let epoch=0,directory=null,motion={sequence:1,direction:'enter',active:true};const sequence={current:1};const loader=vm.runInNewContext(stripTypeScriptTypes('('+source.slice(start,end)+')'),{directoryRequest:{current:{begin(){const mine=++epoch;return()=>mine===epoch;}}},reader:()=>({listDirectory:()=>new Promise(resolve=>calls.push(resolve)),updateSettings:()=>Promise.resolve({})}),setFileContextMenu(){},setInlineEntryEdit(){},setDirectoryMotion:value=>motion=typeof value==='function'?value(motion):value,directoryMotionSequence:sequence,setDirectory:value=>directory=value,rememberRootDirectory,resolveRootDirectory,rootDirectoriesRef:{current:{}},setRootDirectories(){},settingsLoadedRef:{current:false}});
 const refresh=loader('/root','/root');calls.shift()({directory:'/root'});await refresh;assert.equal(motion.active,false);assert.equal(motion.sequence,1);const old=loader('/root','/root');const finishOld=calls.shift(),next=loader('/root','/root/child','enter');calls.shift()({directory:'/root/child'});await next;assert.equal(motion.active,true);assert.equal(motion.sequence,2);finishOld({directory:'/root'});await old;assert.equal(directory.directory,'/root/child');assert.equal(motion.active,true,'stale refresh must not cancel current navigation');const back=loader('/root','/root','exit');calls.shift()({directory:'/root'});await back;assert.equal(motion.direction,'exit');assert.equal(motion.sequence,3);
});

function drawer(edge='left'){
  const d=dom(),h=hooks(),u=ui(d,h),parent=new d.El(),node=new d.El('aside'),origin=new d.El('button');
  parent.computedColumnGap='12px';
  parent.append(node);
  node.offsetWidth=248;
  if(edge==='left'){node.computedMarginLeft='-10px';node.computedMarginRight='-10px';}
  else{node.offsetWidth=186;parent.computedColumnGap='18px';}
  let value;
  const render=(open,reduced=false)=>value=h.render(()=>u.useDrawerMotion(open,reduced,edge,()=>origin),p=>{p.ref.current=p.present?node:null;});
  return{...d,h,u,parent,node,origin,render,get value(){return value;}};
}

test('drawer uses synchronized flex-footprint margin + clipPath for left and right edges, restores focus, and coordinates settle events',async()=>{
  const left=drawer('left');
  let settled=0;
  left.doc.app.addEventListener('zuoren:drawer-settled',()=>{settled++;});
  left.render(true);
  assert.equal(left.animations.length,0,'initial mount does not animate');
  left.doc.activeElement=left.node;
  left.render(false);
  assert.equal(left.value.present,true);
  assert.equal(left.node.inert,true);
  assert.equal(left.doc.activeElement,left.origin);
  assert.equal(left.doc.app.dataset.drawerMotion,'running');
  const exit=left.animations.at(-1);
  assert.equal(exit.options.duration,230);
  assert.equal(exit.frames[0].marginLeft,'-10px');
  assert.equal(exit.frames[2].marginLeft,'-250px');
  assert.equal(exit.frames[2].clipPath,'inset(-12px -12px -16px 248px)');
  exit.finish();
  await Promise.resolve();
  left.render(false);
  assert.equal(left.value.present,false);
  assert.equal(left.doc.app.dataset.drawerMotion,undefined);
  assert.equal(settled,1);
  left.h.unmount();

  const right=drawer('right');
  right.render(false);
  assert.equal(right.value.present,false);
  right.render(true);
  const enter=right.animations.at(-1);
  assert.equal(enter.options.duration,280);
  assert.equal(enter.frames[0].marginRight,'-204px');
  assert.equal(enter.frames[0].clipPath,'inset(-12px 204px -16px -12px)');
  assert.equal(enter.frames[2].marginRight,'0px');
  assert.equal(enter.frames[2].clipPath,'inset(-12px -12px -16px -12px)');
  enter.finish();
  await Promise.resolve();
  assert.equal(right.doc.app.dataset.drawerMotion,undefined);
  right.h.unmount();
});

test('rapid drawer interruption preserves live margin/clipPath and keeps drawerMotion lease continuous',async()=>{
  const f=drawer('right');
  let settled=0;
  f.doc.app.addEventListener('zuoren:drawer-settled',()=>{settled++;});
  f.render(true);
  f.render(false);
  const closing=f.animations.at(-1);
  f.node.computedMarginRight='-120px';
  f.node.computedOpacity='0.52';
  f.node.computedClipPath='inset(-12px 120px -16px -12px)';
  f.render(true);
  assert.equal(f.doc.app.dataset.drawerMotion,'running');
  assert.equal(settled,0,'interruption keeps drawerMotion active without premature settle');
  const reopen=f.animations.at(-1);
  assert.equal(reopen.frames[0].marginRight,'-120px');
  assert.equal(reopen.frames[0].clipPath,'inset(-12px 120px -16px -12px)');
  assert.equal(reopen.frames[0].opacity,'0.52');
  closing.finish();
  await Promise.resolve();
  f.render(true);
  assert.equal(reopen.playState,'running');
  assert.equal(f.doc.app.dataset.drawerMotion,'running');
  reopen.finish();
  await Promise.resolve();
  assert.equal(settled,1);
  assert.equal(f.doc.app.dataset.drawerMotion,undefined);
  f.h.unmount();
});

test('drawer reduced motion cancels active animation and settles immediately without replay',()=>{
  const f=drawer('left');
  let settled=0;
  f.doc.app.addEventListener('zuoren:drawer-settled',()=>{settled++;});
  f.render(true);
  f.render(false);
  const closing=f.animations.at(-1);
  assert.equal(f.doc.app.dataset.drawerMotion,'running');
  f.render(false,true);
  assert.equal(closing.playState,'idle');
  assert.equal(f.value.present,false);
  assert.equal(f.doc.app.dataset.drawerMotion,undefined);
  assert.equal(settled,1);
  const count=f.animations.length;
  f.render(false,false);
  assert.equal(f.animations.length,count);
  f.h.unmount();
});

function topBar(){
  const d=dom(),h=hooks(),u=ui(d,h),parent=new d.El(),node=new d.El('div'),origin=new d.El('button');
  parent.computedRowGap='8px';
  parent.append(node);
  node.offsetHeight=36;
  node.computedMarginTop='4px';
  node.computedMarginBottom='8px';
  let value;
  const render=(open,reduced=false)=>value=h.render(()=>u.useTopBarMotion(open,reduced,()=>origin),p=>{p.ref.current=p.present?node:null;});
  return{...d,h,u,parent,node,origin,render,get value(){return value;}};
}

test('topBar uses synchronized vertical footprint marginTop + clipPath, restores focus, and supports mid-flight interruption',async()=>{
  const f=topBar();
  f.render(false);
  assert.equal(f.value.present,false);
  f.render(true);
  const enter=f.animations.at(-1);
  assert.equal(enter.options.duration,220);
  // footprint = 36 + 4 + 8 + 8 = 56; collapsedMargin = 4 - 56 = -52px
  assert.equal(enter.frames[0].marginTop,'-52px');
  assert.equal(enter.frames[0].clipPath,'inset(56px -12px -16px -12px)');
  assert.equal(enter.frames[2].marginTop,'4px');
  assert.equal(enter.frames[2].clipPath,'inset(0px -12px -16px -12px)');
  enter.finish();
  await Promise.resolve();
  f.doc.activeElement=f.node;
  f.render(false);
  assert.equal(f.node.inert,true);
  assert.equal(f.doc.activeElement,f.origin);
  const exit=f.animations.at(-1);
  assert.equal(exit.options.duration,160);
  assert.equal(exit.frames[2].marginTop,'-52px');
  assert.equal(exit.frames[2].clipPath,'inset(56px -12px -16px -12px)');
  // Reopen mid-flight continues smoothly from live marginTop/clipPath/opacity.
  f.node.computedMarginTop='-24px';
  f.node.computedClipPath='inset(28px -12px -16px -12px)';
  f.node.computedOpacity='0.48';
  f.render(true);
  const reopen=f.animations.at(-1);
  assert.equal(reopen.frames[0].marginTop,'-24px');
  assert.equal(reopen.frames[0].clipPath,'inset(28px -12px -16px -12px)');
  assert.equal(reopen.frames[0].opacity,'0.48');
  exit.finish();
  await Promise.resolve();
  f.render(true);
  assert.equal(f.value.present,true);
  assert.equal(reopen.playState,'running');
  f.render(false,true);
  assert.equal(f.value.present,false);
  assert.equal(reopen.playState,'idle');
  f.h.unmount();
});

function collapseBox(){
  const d=dom(),h=hooks(),u=ui(d,h),node=new d.El('div'),origin=new d.El('button');
  node.offsetHeight=120;
  node.computedHeight='120px';
  node.computedPaddingTop='6px';
  node.computedPaddingBottom='10px';
  let value;
  const render=(open,reduced=false)=>value=h.render(()=>u.useCollapseMotion(open,reduced,()=>origin),p=>{p.ref.current=p.present?node:null;});
  return{...d,h,u,node,origin,render,get value(){return value;}};
}

test('collapseMotion animates height + padding smoothly, supports interruption, and respects reduced motion',async()=>{
  const f=collapseBox();
  f.render(false);
  f.render(true);
  const enter=f.animations.at(-1);
  assert.equal(enter.options.duration,220);
  assert.equal(enter.frames[0].height,'0px');
  assert.equal(enter.frames[0].paddingTop,'0px');
  assert.equal(enter.frames[2].height,'120px');
  assert.equal(enter.frames[2].paddingBottom,'10px');
  enter.finish();
  await Promise.resolve();
  f.render(false);
  const exit=f.animations.at(-1);
  assert.equal(exit.options.duration,160);
  assert.equal(exit.frames[2].height,'0px');
  f.node.computedHeight='54px';
  f.node.computedPaddingTop='3px';
  f.node.computedPaddingBottom='5px';
  f.node.computedOpacity='0.44';
  f.render(true);
  const reopen=f.animations.at(-1);
  assert.equal(reopen.frames[0].height,'54px');
  assert.equal(reopen.frames[0].paddingTop,'3px');
  assert.equal(reopen.frames[0].opacity,'0.44');
  f.render(false,true);
  assert.equal(f.value.present,false);
  assert.equal(reopen.playState,'idle');
  f.h.unmount();
});
