// Component regression tests use fake native views; no API or Keychain access.
const {test}=require('node:test');
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),vm=require('node:vm'),ts=require('typescript');
const qa=name=>require(process.env.QA_NODE_MODULES?path.join(process.env.QA_NODE_MODULES,name):name);
const React=qa('react'),{create,act}=qa('react-test-renderer');
globalThis.IS_REACT_ACT_ENVIRONMENT=true;
const {useI18n}=require('./i18n-fixture.cjs');
const compile=(file,modules)=>{
 const code=ts.transpileModule(fs.readFileSync(path.resolve(__dirname,'../src',file),'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,jsx:ts.JsxEmit.ReactJSX}}).outputText;
 const loaded={exports:{}};
 vm.runInNewContext('(function(require,module,exports){'+code+'\n})',{setTimeout,clearTimeout})(name=>{
  if(name==='react')return React;if(name==='react/jsx-runtime')return qa('react/jsx-runtime');
  if(!(name in modules))throw Error('Unexpected import '+name);return modules[name];
 },loaded,loaded.exports);return loaded.exports;
};
const flatten=value=>Array.isArray(value)?Object.assign({},...value.map(flatten)):value;

test('order value stays readable through zero-size first layout, resize and data changes without native auto-fit',async()=>{
 const viewport={width:390,fontScale:1};
 const {OrderValue}=compile('features/dashboard/OrderValue.tsx',{'react-native':{View:'View',Text:'Text',StyleSheet:{create:v=>v},useWindowDimensions:()=>viewport}});
 let root;const render=value=>React.createElement(OrderValue,{value,colour:'#1C1C1E',muted:'#626D7C'});
 await act(async()=>{root=create(render('12.345.678'));});
 try{
  const amount=()=>root.root.findByProps({testID:'dashboard-order-value'});
  const layout=width=>act(async()=>root.root.findByType('View').props.onLayout({nativeEvent:{layout:{width}}}));
  const {fontSize:initial,lineHeight}=flatten(amount().props.style);
  assert(lineHeight>=initial*1.2,'Digits must not be cut at the top');
  assert(initial>=30);assert(!amount().props.adjustsFontSizeToFit);
  await layout(0);assert.equal(flatten(amount().props.style).fontSize,initial);
  for(const width of [280,350,390,480]){
   await layout(width);
   for(const value of ['—','0','1.234.567','9.007.199.254.740.991']){
    await act(async()=>root.update(render(value)));
    assert(flatten(amount().props.style).fontSize>=20);assert.equal(flatten(amount().props.style).lineHeight,lineHeight,'The card must not change height');
    assert.equal(amount().props.accessibilityLabel,value+' VND');assert.equal(amount().props.children[0],value);
   }
  }
  viewport.fontScale=2;
  await act(async()=>root.update(render('9.007.199.254.740.991')));
  assert(flatten(amount().props.style).fontSize*amount().props.maxFontSizeMultiplier>=20);
 }finally{await act(async()=>root.unmount());}
});

test('native glass and blur keep a contrast layer above the effect in both themes',()=>{
 const recipe=compile('components/layout/dockAppearance.ts',{});
 for(const os of ['ios','android'])for(const available of [true,false])for(const dark of [false,true]){
  const {DockMaterial}=compile('components/layout/DockMaterial.tsx',{
   'react-native':{Platform:{OS:os},View:'View',StyleSheet:{absoluteFill:{position:'absolute'}}},
   'expo-blur':{BlurView:'BlurView'},'expo-glass-effect':{GlassView:'GlassView',isGlassEffectAPIAvailable:()=>available,isLiquidGlassAvailable:()=>true},
   './dockAppearance':recipe,'./dockGeometry':{DOCK_RADIUS:33},
  });
  const result=DockMaterial({dark,opaque:false}),[effect,overlay]=result.props.children;
  assert.equal(effect.type,os==='ios'&&available?'GlassView':'BlurView');
  assert.equal(overlay.props.testID,'dock-material');
  const colour=flatten(overlay.props.style).backgroundColor;
  assert.equal(colour,recipe.dockAppearance(dark).frost);
  assert(parseInt(colour.slice(-2),16)/255>=.9);
  if(effect.type==='GlassView')assert.equal(effect.props.colorScheme,dark?'dark':'light');
 }
});

test('Reduce Transparency uses a solid surface without constructing glass or blur',()=>{
 const recipe=compile('components/layout/dockAppearance.ts',{});
 const {DockMaterial}=compile('components/layout/DockMaterial.tsx',{
  'react-native':{Platform:{OS:'ios'},View:'View',StyleSheet:{absoluteFill:{position:'absolute'}}},'expo-blur':{BlurView:'BlurView'},
  'expo-glass-effect':{GlassView:'GlassView',isGlassEffectAPIAvailable:()=>{throw Error('Must skip native effect');}},'./dockAppearance':recipe,'./dockGeometry':{DOCK_RADIUS:33},
 });
 for(const dark of [true,false]){
  const result=DockMaterial({dark,opaque:true});assert.equal(result.type,'View');
  assert.equal(flatten(result.props.style).backgroundColor,recipe.dockAppearance(dark).solid);
 }
});

test('compact dock uses iPhone home-indicator clearance and keeps Android navigation safe',()=>{
 for(const os of ['ios','android','web']){
  const geometry=compile('components/layout/dockGeometry.ts',{'react-native':{Platform:{OS:os}}});
  for(const safe of [0,20,24,34,50]){
   const bottom=geometry.dockBottomInset(safe);
   if(os==='ios'&&safe>=30){assert(bottom<safe);assert(bottom>=safe-18);assert(bottom>=12);}
   else assert(bottom>=safe);
   assert(bottom>=8);
   assert.equal(geometry.dockContentInset(safe)-geometry.DOCK_HEIGHT-bottom,12,'Composer and lists reserve exactly the dock footprint plus a gap');
  }
  assert(geometry.DOCK_HEIGHT<=88,'The entire dock must be compact, including the raised logo');
  assert(geometry.DOCK_HEIGHT-geometry.DOCK_BAR_TOP>=44,'Tab touch targets remain usable');
  assert(geometry.ASSISTANT_BUTTON_SIZE>=44&&geometry.ASSISTANT_BUTTON_SIZE<=64);
 }
});

// Animated values that hold plain numbers. Running animations wait in `pending` until a test ends them.
function animated(pending){
 const number=value=>typeof value==='number'?value:value.value;
 const derived=read=>({get value(){return read();},interpolate:options=>line(()=>read(),options)});
 const line=(read,{inputRange:[a,b],outputRange:[from,to]})=>derived(()=>from+(to-from)*Math.min(1,Math.max(0,(read()-a)/(b-a))));
 class Value{
  constructor(value){this.value=value;}
  setValue(value){this.value=value;}
  stopAnimation(){}
  interpolate(options){return line(()=>this.value,options);}
 }
 const animate=(value,{toValue})=>({finish(){value.setValue(toValue);},start(){this.finish();},stop(){}});
 const together=parts=>({finish(){parts.forEach(part=>part.finish());},
  start(done){const run={end:()=>{this.finish();done?.({finished:true});}};this.run=run;pending.add(run);},stop(){pending.delete(this.run);}});
 const of=work=>(a,b)=>derived(()=>work(number(a),number(b)));
 return {Value,View:'AnimatedView',timing:animate,spring:animate,parallel:together,sequence:together,
  add:of((a,b)=>a+b),subtract:of((a,b)=>a-b),multiply:of((a,b)=>a*b),divide:of((a,b)=>a/b)};
}

test('the selection crosses the bar as one drop of system glass and leaves nothing over the labels at rest',async()=>{
 const pending=new Set();
 const finish=()=>act(async()=>{for(const run of [...pending]){pending.delete(run);run.end();}});
 const load=available=>compile('components/ui/LiquidGlass.tsx',{
  'react-native':{Platform:{OS:'ios'},View:'View',StyleSheet:{create:v=>v,absoluteFill:{},hairlineWidth:.5},Animated:animated(pending),Easing:{out:v=>v,quad:v=>v,cubic:v=>v},
   AccessibilityInfo:{isReduceTransparencyEnabled:async()=>false,addEventListener:()=>({remove(){}})}},
  'expo-glass-effect':{GlassView:'GlassView',isGlassEffectAPIAvailable:()=>available,isLiquidGlassAvailable:()=>true},
 });
 for(const available of [true,false]){
  const {useLiquidMove,LiquidLens}=load(available);let move;
  const Bar=({x,shown=true,width=70,reduceMotion=false})=>{move=useLiquidMove({x,width,radius:24,shown,reduceMotion});return React.createElement(LiquidLens,{move,dark:false,testID:'lens'});};
  let root;await act(async()=>{root=create(React.createElement(Bar,{x:0}));});
  const glass=()=>root.root.findAllByType('GlassView')[0]?.props.glassEffectStyle;
  const at=()=>move.pill.transform[0].translateX.value;
  try{
   assert.equal(glass(),undefined,'No glass while the selection rests');assert.equal(at(),0);
   await act(async()=>root.update(React.createElement(Bar,{x:140})));
   assert.equal(move.moving,true);assert.equal(glass(),available?'clear':undefined);
   // A second tap replaces the move under way.
   await act(async()=>root.update(React.createElement(Bar,{x:280})));
   assert.equal(pending.size,1);
   await finish();
   assert.equal(move.moving,false);assert.equal(glass(),undefined,'The glass is taken away, not only cleared');assert.equal(at(),280);
   assert.equal(move.pill.opacity.value,1);assert.equal(move.lift.value,0);
   await act(async()=>root.update(React.createElement(Bar,{x:140,shown:false})));await finish();
   assert.equal(move.pill.opacity.value,0,'The raised logo shows its own selection');
   await act(async()=>root.update(React.createElement(Bar,{x:0,reduceMotion:true})));
   assert.equal(pending.size,0);assert.equal(at(),0);assert.equal(move.moving,false);
   await act(async()=>root.update(React.createElement(Bar,{x:90,width:90})));
   assert.equal(pending.size,0,'A new width places the selection without a slide');assert.equal(at(),90);
  }finally{await act(async()=>root.unmount());}
 }
});

test('a switch uses the system control where Liquid Glass exists and the drawn one elsewhere',async()=>{
 const native={View:'View',Text:'Text',StyleSheet:{create:v=>v},Animated:{View:'AnimatedView'}};
 for(const system of [true,false]){
  const chosen=[];
  const {Segmented}=compile('components/ui/Segmented.tsx',{'react-native':native,'../layout/useLayout':{useNarrowLayout:()=>false},'../layout/useReducedMotion':{useReducedMotion:()=>true},
   '../../theme/ThemeProvider':{useTheme:()=>({ui:{},isDark:true})},'./LiquidGlass':{LiquidLens:'Lens',useLiquidMove:()=>({})},'./Tap':{Tap:'Tap'},
   './NativeSegments':{hasNativeSegments:()=>system,NativeSegments:'SystemSwitch'}});
  let root;await act(async()=>{root=create(React.createElement(Segmented,{label:'Ngôn ngữ',options:[['vi','Tiếng Việt'],['en','English'],['zh','简体中文'],['hk','繁體中文']],value:'en',onChange:value=>chosen.push(value)}));});
  try{
   const drawn=root.root.findAllByType('Tap'),native=root.root.findAllByType('SystemSwitch');
   assert.equal(drawn.length,system?0:4);assert.equal(native.length,system?1:0);
   if(!system){drawn[2].props.onPress();assert.deepEqual(chosen,['zh']);continue;}
   const {props}=native[0];
   assert.deepEqual([...props.titles],['Tiếng Việt','English','简体中文','繁體中文']);assert.equal(props.index,1);assert.equal(props.dark,true);assert.equal(props.label,'Ngôn ngữ');
   props.onChange(1);props.onChange(9);assert.deepEqual(chosen,[],'Only a real change is reported');
   props.onChange(2);assert.deepEqual(chosen,['zh']);
  }finally{await act(async()=>root.unmount());}
 }
});

test('the raised logo and selection are positioned before the first native layout, including remount and resize',async()=>{
 const viewport={width:390};
 const native={Platform:{OS:'ios',select:styles=>styles.ios||styles.default},StyleSheet:{create:v=>v,absoluteFill:{},hairlineWidth:.5},
  View:'View',Text:'Text',Image:'Image',Pressable:({children,...props})=>React.createElement('Pressable',props,typeof children==='function'?children({pressed:false}):children),useWindowDimensions:()=>viewport,
  AccessibilityInfo:{isReduceTransparencyEnabled:async()=>false,addEventListener:()=>({remove(){}})},
  Animated:animated(new Set()),Easing:{out:v=>v,quad:v=>v,cubic:v=>v}};
 const geometry=compile('components/layout/dockGeometry.ts',{'react-native':native});
 const tokens=compile('theme/tokens.ts',{});
 const {createMobileStyles}=compile('theme/mobileStyles.ts',{'react-native':native,'./tokens':tokens,'../components/layout/dockGeometry':geometry});
 const ui=createMobileStyles(tokens.LIGHT_IOS,false,tokens.BRAND);
 const {BottomNav}=compile('components/layout/BottomNav.tsx',{
  'react-native':native,'expo-haptics':{selectionAsync:async()=>{}},
  'react-native-safe-area-context':{useSafeAreaInsets:()=>({bottom:34})},
  '../../theme/ThemeProvider':{useTheme:()=>({ui,isDark:false,BRAND:tokens.BRAND})},
  '../ui/InterfaceIcon':{InterfaceIcon:'Icon'},
  '../ui/LiquidGlass':compile('components/ui/LiquidGlass.tsx',{'react-native':native,
   'expo-glass-effect':{GlassView:'GlassView',isGlassEffectAPIAvailable:()=>true,isLiquidGlassAvailable:()=>true}}),
  'react-native-svg':{__esModule:true,default:'Svg',Defs:'Defs',LinearGradient:'Gradient',Path:'Path',Stop:'Stop'},
  './DockMask':{DockMask:({children})=>React.createElement('Mask',null,children)},
  './DockMaterial':{DockMaterial:'Material'},'./dockAppearance':compile('components/layout/dockAppearance.ts',{}),
  './dockGeometry':geometry,'../../i18n/LanguageProvider':{useI18n},
  './navItems':compile('components/layout/navItems.ts',{'../../../assets/sellerpilot-tab-logo.png':1}),'./useKeyboard':{KEYBOARD_SPRING:{}},
 });
 let root;const selected=[];
 const render=(tab,hidden)=>React.createElement(BottomNav,{tab,hidden,onTab:next=>selected.push(next),reduceMotion:true});
 await act(async()=>{root=create(render('orders'));});
 try{
  const verify=index=>{
   const dock=flatten(root.root.findByProps({testID:'bottom-dock'}).props.style);
   const assistant=root.root.findAllByType('Pressable').find(node=>node.props.accessibilityLabel==='SellerPilot');
   assert.equal(flatten(assistant.props.style).left,(dock.width-geometry.ASSISTANT_BUTTON_SIZE)/2,'Centered immediately, without sending any onLayout event');
   assert.equal(dock.bottom,16);
   const lens=flatten(root.root.findByProps({testID:'dock-selection'}).props.style);
   assert(Math.abs(lens.transform[0].translateX.value-index*(dock.width-10)/5)<.01,'No lens sliding in from the wrong tab on mount/resize');
  };
  verify(3);
  viewport.width=320;await act(async()=>root.update(render('orders')));verify(3);
  await act(async()=>root.update(render('home')));verify(0);
  await act(async()=>root.root.findAllByType('Pressable').find(node=>node.props.accessibilityLabel==='SellerPilot').props.onPress());
  assert.deepEqual(selected,['assistant']);
  const dock=()=>root.root.findByProps({testID:'bottom-dock'}).props,drop=()=>flatten(dock().style).transform[0].translateY.value;
  assert.equal(drop(),0);
  await act(async()=>root.update(render('home',true)));
  assert(drop()>=geometry.DOCK_HEIGHT+16,'The whole dock leaves the screen under the keyboard');assert.equal(dock().pointerEvents,'none');
  await act(async()=>root.update(render('home',false)));assert.equal(drop(),0);
 }finally{await act(async()=>root.unmount());}
});
