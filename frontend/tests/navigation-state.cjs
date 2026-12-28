// Component-level render counts and native animation lifecycle; no API calls.
const {test}=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path'),vm=require('node:vm'),ts=require('typescript');
const qa=name=>require(process.env.QA_NODE_MODULES?path.join(process.env.QA_NODE_MODULES,name):name);
const React=qa('react'),{create,act}=qa('react-test-renderer');
globalThis.IS_REACT_ACT_ENVIRONMENT=true;
const {useI18n}=require('./i18n-fixture.cjs');
function compile(file,modules){
 const code=ts.transpileModule(fs.readFileSync(path.resolve(__dirname,'../src',file),'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,jsx:ts.JsxEmit.ReactJSX}}).outputText;
 const result={exports:{}};
 vm.runInNewContext('(function(require,module,exports){'+code+'\n})',{setTimeout,clearTimeout})(name=>{
  if(name==='react')return React;if(name==='react/jsx-runtime')return qa('react/jsx-runtime');
  if(!(name in modules))throw Error('Unexpected dependency '+name);return modules[name];
 },result,result.exports);return result.exports;
}
const flatten=style=>Array.isArray(style)?Object.assign({},...style.map(flatten)):style;

test('tab roots switch without an opacity/translation queue; unrelated tabs and glass do not rerender on dashboard updates',async()=>{
 const renders={dashboard:0,assistant:0,products:0,orders:0,settings:0,dock:0},mounts={assistant:0};
 let dashboard={days:1,selectedDate:null,data:{tasks:{},order_count:1},loading:false,refreshing:false,error:'',onDate(){},onDays(){},refresh(){},pullRefresh(){}};
 const ui={outer:{},app:{},host:{},scene:{position:'absolute'},header:{}};
 let wide=false,typing=false,live=false,announce,opened;const system=[],read=[];
 const feed={items:[],unread:0,tasks:undefined,refresh:async()=>{},markRead:async()=>{read.push(1);}};
 function Dashboard(){renders.dashboard++;return React.createElement('Dashboard');}
 const Assistant=React.forwardRef(function Assistant(props,ref){
  renders.assistant++;const [draft,setDraft]=React.useState('');
  React.useEffect(()=>{mounts.assistant++;},[]);
  React.useImperativeHandle(ref,()=>({ask:setDraft}));
  return React.createElement('Chat',{draft,setDraft,active:props.active});
 });
 function Panel({route}){renders[route.kind]++;return React.createElement('Panel',{kind:route.kind});}
 const Dock=React.memo(function Dock(props){renders.dock++;return React.createElement('Dock',props);});
 const {AppShell}=compile('app/AppShell.tsx',{
  'expo-status-bar':{StatusBar:'StatusBar'},
  'react-native':{View:'View',Text:'Text',Linking:{openURL:async()=>{}},Keyboard:{dismiss(){}}},
  'react-native-safe-area-context':{useSafeAreaInsets:()=>({top:44,bottom:34})},
  '../api/client':{STORE_URL:'https://store.example.test'},'../features/dashboard/useManagement':{useManagement:()=>dashboard},
  './navigation':{initialTab:()=> 'home'},'../components/layout/TopBar':{TopBar:'TopBar',HEADER_HEIGHT:72},
  '../components/layout/BottomNav':{BottomNav:Dock},'../features/dashboard/DashboardScreen':{DashboardScreen:Dashboard},
  '../features/dashboard/ManagementSheet':{ManagementSheet:Panel},'../features/assistant/AssistantChat':{AssistantChat:Assistant},
  '../theme/ThemeProvider':{useTheme:()=>({ui}),usePaperTheme:on=>({IOS:{bg:on?'paper':'page'}}),PaperTheme:({children})=>children},'../integrations/extension':{inExtension:()=>false},
  '../integrations/ExtensionBar':{},'../i18n/LanguageProvider':{useI18n},
  '../components/layout/SideNav':{SideNav:'SideNav'},'../components/layout/useLayout':{useWideLayout:()=>wide},
  '../components/layout/KeyboardFrame':{KeyboardFrame:'KeyboardFrame'},'../components/layout/useKeyboard':{useKeyboard:()=>({visible:typing})},
  '../features/assistant/live/liveOpen':{useLiveOpen:()=>live},
  '../features/notifications/content':{notificationText:item=>({title:item.kind,body:''}),openNotification:(kind,open)=>open({kind})},
  '../features/notifications/NotificationBanner':{NotificationBanner:'Banner'},
  '../features/notifications/system':{listenSystem:open=>{opened=open;return()=>{};},showSystem:(...shown)=>system.push(shown)},
  '../features/notifications/systemAlerts':{systemAlerts:{restore:async()=>{}}},
  '../features/notifications/useNotifications':{useNotifications:onNews=>{announce=onNews;return feed;}},
  '../components/layout/useReducedMotion':{useReducedMotion:()=>false},
 });
 const props={darkMode:false,onDarkModeChange(){}};let root;
 await act(async()=>{root=create(React.createElement(AppShell,props));});
 const select=tab=>act(async()=>root.root.findByType('Dock').props.onTab(tab));
 try{
  const warm={...renders};
  for(const tab of ['products','orders','shop'])await select(tab);
  assert.equal(renders.dashboard,warm.dashboard);assert.equal(renders.assistant,warm.assistant,'A hidden conversation must not be parsed again for every unrelated tab switch');
  await select('assistant');
  const top=()=>root.root.findByType('TopBar').props.floating;
  assert.equal(top(),true,'On a phone the conversation runs under the header');
  await act(async()=>root.root.findByType('Chat').props.setDraft('Giữ bản nháp này'));
  const before={...renders};
  dashboard={...dashboard,data:{tasks:{},order_count:2}};
  await act(async()=>root.update(React.createElement(AppShell,props)));
  assert.equal(renders.assistant,before.assistant);assert.equal(renders.products,before.products);assert.equal(renders.orders,before.orders);assert.equal(renders.dock,before.dock,'Do not reconfigure the glass during dashboard polling');
  assert.equal(renders.dashboard,before.dashboard+1);
  await select('home');assert.equal(top(),false);await select('assistant');
  assert.equal(root.root.findByType('Chat').props.draft,'Giữ bản nháp này');assert.equal(mounts.assistant,1);
  for(const tab of ['products','orders','assistant','shop','home']){
   await select(tab);
   for(const key of ['home','products','orders','assistant','shop']){
    const scene=root.root.findByProps({testID:'tab-scene-'+key}),style=flatten(scene.props.style);
    assert.equal(style.display,key===tab?'flex':'none');assert.equal(scene.props.pointerEvents,key===tab?'auto':'none');
    assert.equal(scene.props['aria-hidden'],key!==tab);assert(!('opacity' in style)&&!('transform' in style));
   }
  }
  typing=true;await act(async()=>root.update(React.createElement(AppShell,{...props,darkMode:true})));
  assert.equal(root.root.findByType('Dock').props.hidden,true,'The dock never sits between the composer and the keyboard');
  typing=false;wide=true;await act(async()=>root.update(React.createElement(AppShell,props)));
  assert.equal(root.root.findAllByType('Dock').length,0);assert.equal(root.root.findAllByType('SideNav').length,1);
  assert.equal(root.root.findByType('TopBar').props.floating,false);
  // News keeps every tab as it is, waits while Live is on and opens the right list.
  const quiet={...renders};
  await act(async()=>announce([{id:7,kind:'orders'},{id:6,kind:'inventory'}]));
  assert.equal(root.root.findByType('Banner').props.item.id,7);assert.deepEqual(system.map(item=>item[0]),['orders','inventory']);
  assert.deepEqual({...renders},quiet);
  live=true;await act(async()=>root.update(React.createElement(AppShell,props)));assert.equal(root.root.findAllByType('Banner').length,0);
  live=false;await act(async()=>root.update(React.createElement(AppShell,props)));
  await act(async()=>root.root.findByType('Banner').props.onOpen());
  assert.equal(root.root.findAllByType('Banner').length,0);assert.equal(read.length,1);
  await act(async()=>opened('inventory'));assert.equal(read.length,2,'A tapped phone alert opens its list as well');
  await act(async()=>root.root.findByType('SideNav').props.onTab('assistant'));
  assert.equal(root.root.findByType('Chat').props.draft,'Giữ bản nháp này','Changing the window width keeps the unsent message');
 }finally{await act(async()=>root.unmount());}
});

test('on iOS every layout change of the keyboard lands in one animated commit',async()=>{
 const listeners={},animations=[],commits=[];let root;
 const {useKeyboard}=compile('components/layout/useKeyboard.ts',{'react-native':{Platform:{OS:'ios'},Dimensions:{get:()=>({height:844})},
  Keyboard:{addListener:(name,run)=>{(listeners[name]??=new Set()).add(run);return{remove(){listeners[name].delete(run);}};}},
  LayoutAnimation:{Types:{spring:'spring'},configureNext:config=>animations.push(config)}}});
 const seen={};
 const Reader=({name})=>{seen[name]=useKeyboard();return null;};
 const Screen=()=>{React.useLayoutEffect(()=>{commits.push({...seen});});const {visible}=useKeyboard();return React.createElement(React.Fragment,null,React.createElement(Reader,{name:'frame'}),String(visible));};
 const send=(name,screenY,duration=250)=>act(async()=>{for(const run of listeners[name])run({duration,endCoordinates:{screenY,height:844-screenY}});});
 await act(async()=>{root=create(React.createElement(Screen));});commits.length=0;
 try{
  await send('keyboardWillShow',508);
  assert.equal(seen.frame.covered,336);assert.equal(root.toJSON(),'true');
  assert.equal(commits.length,1,'The frame, the chat box and the dock move together');
  assert(animations.length>0&&animations.every(({duration,update})=>duration>250&&update.type==='spring'));
  const before=animations.length;await send('keyboardWillShow',508);assert.equal(animations.length,before,'The same keyboard again moves nothing');
  await send('keyboardWillShow',463);assert.equal(seen.frame.covered,381,'A taller keyboard');
  const still=animations.length;await send('keyboardWillHide',844,0);assert.equal(animations.length,still,'A cut stays a cut');
  assert.equal(seen.frame.visible,false);assert.equal(seen.frame.covered,undefined);
 }finally{await act(async()=>root.unmount());}
 assert.equal(listeners.keyboardWillShow.size+listeners.keyboardWillHide.size,0);
});

test('typing loops pause in hidden tabs and never hold native list-render interactions',async()=>{
 const loops=[],timings=[];let onReduce,root;
 class Value{setValue(){}interpolate(){return 0;}}
 const {TypingIndicator}=compile('features/assistant/TypingIndicator.tsx',{
  'react-native':{View:'View',Text:'Text',Image:'Image',Platform:{OS:'ios'},AccessibilityInfo:{isReduceMotionEnabled:async()=>false,addEventListener:(_,fn)=>{onReduce=fn;return{remove(){}};}},
   Animated:{Value,View:'AnimatedView',timing:(_,config)=>{timings.push(config);return{};},delay:()=>({}),sequence:()=>({}),loop:()=>{const loop={active:false,start(){this.active=true;},stop(){this.active=false;}};loops.push(loop);return loop;}},Easing:{inOut:v=>v,quad:v=>v,sin:v=>v}},
  '../../components/ui/BrandLogo':{BrandLogo:'Logo'},'../../components/layout/navItems':{ASSISTANT_LOGO:1},'../../theme/ThemeProvider':{useTheme:()=>({ui:{},IOS:{secondary:'#666'},isDark:false})},'../../i18n/LanguageProvider':{useI18n},
 });
 const render=active=>React.createElement(TypingIndicator,{active});
 await act(async()=>{root=create(render(true));});
 try{
  assert.equal(loops.filter(l=>l.active).length,4,'Three dots and the emblem');assert(timings.every(t=>t.isInteraction===false&&t.useNativeDriver===true));
  await act(async()=>root.update(render(false)));assert.equal(loops.filter(l=>l.active).length,0);
  await act(async()=>root.update(render(true)));assert.equal(loops.filter(l=>l.active).length,4);
  await act(async()=>onReduce(true));assert.equal(loops.filter(l=>l.active).length,0);
 }finally{await act(async()=>root.unmount());}
 assert.equal(loops.filter(l=>l.active).length,0);
});

test('chat controls and tabs use SF Symbols on iOS, with bundled fallback glyphs on web/Android',()=>{
 const ios=compile('components/ui/NativeSymbol.ios.tsx',{'expo-symbols':{SymbolView:'Symbol'}});
 const fallback=compile('components/ui/NativeSymbol.tsx',{});
 for(const platform of ['ios','android','web']){
  const native=platform==='ios'?ios:fallback;
  const modules={'./NativeSymbol':native,'@expo/vector-icons':{Ionicons:'Glyph'},'react-native':{Platform:{OS:platform}},'react-native-svg':{__esModule:true,default:'Svg',Path:'Path',Rect:'Rect'}};
  const {SystemIcon}=compile('components/ui/SystemIcon.tsx',modules),{InterfaceIcon}=compile('components/ui/InterfaceIcon.tsx',modules);
  for(const [name,symbol] of Object.entries({'create-outline':'square.and.pencil','copy-outline':'doc.on.doc','share-outline':'square.and.arrow.up',add:'plus',stop:'stop.fill'})){
   const icon=SystemIcon({name,size:22,color:'#eee'}),result=icon.type(icon.props);
   if(native===ios){assert.equal(result.type,'Symbol');assert.equal(result.props.name,symbol);assert.equal(result.props.tintColor,'#eee');assert.equal(result.props.size,22);}
   else assert.equal(result.props.children.type,'Glyph');
  }
  const tab=InterfaceIcon({name:'products',color:'#123'}),result=tab.type(tab.props);
  if(native===ios)assert.equal(result.props.name,'cube');else{
   const svg=result.props.children;assert.equal(svg.type,'Svg');
   if(platform==='web'){
    assert.equal(svg.props['aria-hidden'],true);assert(!svg.props.focusable);
    for(const prop of ['accessible','accessibilityElementsHidden','importantForAccessibility'])assert.equal(prop in svg.props,false,prop+' must not reach the web SVG');
   }else{assert.equal(svg.props.accessible,false);assert.equal(svg.props.accessibilityElementsHidden,true);}
  }
 }
});

