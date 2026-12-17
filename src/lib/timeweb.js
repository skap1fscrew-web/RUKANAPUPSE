// Адаптер только используемых приложением операций. Секретов БД в браузере нет.
export function createTimewebClient({base='',fetcher=globalThis.fetch,scope=globalThis}={}) {
 let current=null,csrf=null,authLoaded=false,cursor=null,cursorLoading=null,timer=null,polling=false;
 const listeners=new Set(),channels=new Set();
 const announce=(event)=>{for(const fn of listeners)fn(event,current);};
 async function request(path,options={},retryRead=false) {
  const retryDelays=retryRead?[1000,3000,8000]:[];
  for(let attempt=0;;attempt++) {
   let response;
   let value;
   try {
    response=await fetcher(base+path,{credentials:'include',...options,headers:{...(options.body?{'Content-Type':'application/json'}:{}),...(csrf?{'x-csrf-token':csrf}:{}),...options.headers}});
    value=await response.json();
   }catch(error){
    if(options.signal?.aborted)throw error;
   }
   const unavailable=!response||[502,503,504].includes(response.status);
   const incomplete=response?.ok&&value===undefined;
   if((unavailable||incomplete)&&attempt<retryDelays.length){
    await new Promise(resolve=>(scope.setTimeout||globalThis.setTimeout)(resolve,retryDelays[attempt]));
    continue;
   }
   if(response?.ok&&!incomplete)return value;
   if(response?.status===401&&current){current=null;csrf=null;authLoaded=false;announce('SIGNED_OUT');}
   const message=value?.error||(unavailable||incomplete?'Сервис временно недоступен. Повторите загрузку.':'Не удалось выполнить запрос');
   throw Object.assign(new Error(message),{status:response?.status});
  }
 }
 async function getSession() {if(!authLoaded){const data=await request('/api/auth/session',{},true);current=data.user?{user:data.user}:null;csrf=data.csrf;authLoaded=true;}return {data:{session:current},error:null};}
 async function baseline() {
  await getSession();if(!current)throw new Error('Войдите в сервис');
  if(cursor===null){cursorLoading??=request('/api/events',{},true).then(data=>{cursor=data.cursor;}).finally(()=>{cursorLoading=null;});await cursorLoading;}
 }
 async function poll() {
  if(polling||!channels.size||!current||scope.document?.hidden)return;
  polling=true;
  try {
   await baseline();const data=await request('/api/events?since='+encodeURIComponent(cursor));
   for(const event of data.events){for(const ch of channels){for(const sub of ch.subs){if(sub.filter.table!==event.table)continue;
    const f=sub.filter.filter;if(f){const [column,...rest]=f.split('=eq.');if(String(event.new?.[column]??event.old?.[column])!==rest.join('=eq.'))continue;}
    sub.callback(event);
   }}}
   cursor=data.cursor;
  }catch{/* Сохраняем курсор: после восстановления связи будут получены пропущенные изменения. */}
  finally{polling=false;}
 }
 class Query {
  constructor(table){this.input={table,operation:'select',filters:[]};this.single=false;this.promise=null;}
  select(columns){if(columns)this.input.select=columns;return this;}
  eq(column,value){this.input.filters.push({column,operator:'eq',value});return this;}
  neq(column,value){this.input.filters.push({column,operator:'neq',value});return this;}
  like(column,value){this.input.filters.push({column,operator:'like',value});return this;}
  purchaseEdit(remove){this.input.purchaseEdit={version:1,remove};return this;}
  maybeSingle(){this.single=true;return this;}
  upsert(row){this.input.operation='upsert';this.input.row=row;return this;}
  insert(row){this.input.operation='insert';this.input.row=row;return this;}
  update(row){this.input.operation='update';this.input.row=row;return this;}
  delete(){this.input.operation='delete';return this;}
  async execute(){try{
   await baseline();let data=[];
   const reading=this.input.operation==='select';
   for(let offset=0;;offset+=1000){const page=await request('/api/data/query',{method:'POST',body:JSON.stringify({...this.input,offset,limit:1000})},reading);data.push(...page.data);if(!reading||page.data.length<1000||this.single)break;}
   if(this.single&&data.length>1)throw new Error('Найдено несколько записей');
   return {data:this.single?(data[0]??null):data,error:null};
  }catch(error){return {data:null,error};}}
  then(resolve,reject){this.promise??=this.execute();return this.promise.then(resolve,reject);}
 }
 const client={
  from:table=>new Query(table),
  channel:()=>{
   const ch={subs:[],on(_kind,filter,callback){this.subs.push({filter,callback});return this;},subscribe(){channels.add(this);if(!timer){timer=scope.setInterval(poll,5000);timer?.unref?.();}void baseline().then(poll).catch(()=>{});return this;}};return ch;
  },
  removeChannel:ch=>{channels.delete(ch);if(!channels.size&&timer){scope.clearInterval(timer);timer=null;}},
  auth:{
   getSession,
   onAuthStateChange:fn=>{listeners.add(fn);return {data:{subscription:{unsubscribe:()=>listeners.delete(fn)}}};},
   async signInWithPassword(credentials){try{const data=await request('/api/auth/login',{method:'POST',body:JSON.stringify(credentials)});csrf=data.csrf;current={user:data.user};authLoaded=true;cursor=null;announce('SIGNED_IN');return {data:{session:current},error:null};}catch(error){return {data:null,error};}},
   async signOut(){try{await getSession();await request('/api/auth/logout',{method:'POST',body:'{}'});current=null;csrf=null;cursor=null;announce('SIGNED_OUT');return {error:null};}catch(error){return {error};}},
   async resetPasswordForEmail(email){try{await request('/api/auth/reset',{method:'POST',body:JSON.stringify({email})});return {error:null};}catch(error){return {error};}},
  },
  async invoke(name,options={}){await getSession();return fetcher(base+'/functions/v1/'+name,{credentials:'include',...options,headers:{...options.headers,...(csrf?{'x-csrf-token':csrf}:{})}});},
  loadTaxSettings(month,signal){return request('/api/tax-settings?month='+encodeURIComponent(month),{signal},true);},
  async saveTaxSettings(month,rates){await getSession();return request('/api/tax-settings',{method:'POST',body:JSON.stringify({month,rates})});},
  async decideProductAbc(project,id,action){await getSession();return request('/api/product-abc/decision',{method:'POST',body:JSON.stringify({project,id,action})});},
  async saveManualProductAbc(project,productId,market,category){
   await getSession();
   return request('/api/product-abc/manual',{method:'POST',body:JSON.stringify({project,productId,market,category})});
  },
  async confirmReset(token,password){return request('/api/auth/reset/confirm',{method:'POST',body:JSON.stringify({token,password})});},
 };
 return client;
}
