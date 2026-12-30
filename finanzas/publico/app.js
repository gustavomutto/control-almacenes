{
const $=i=>document.getElementById(i),esc=s=>String(s??'').replace(/[&<>"']/g,c=>'&#'+c.charCodeAt(0)+';');
const nf=new Intl.NumberFormat('es-CO',{maximumFractionDigits:0}),$$=n=>(n<0?'−':'')+'$\u00a0'+nf.format(Math.abs(Math.round(n)));
const p2=n=>String(n).padStart(2,'0'),hoy=()=>{const d=new Date();return d.getFullYear()+'-'+p2(d.getMonth()+1)+'-'+p2(d.getDate())};
const mas=(m,k)=>{const[y,x]=m.split('-').map(Number),d=new Date(y,x-1+k,1);return d.getFullYear()+'-'+p2(d.getMonth()+1)};
const ult=m=>{const[y,x]=m.split('-').map(Number);return new Date(y,x,0).getDate()};
const fd=(f,o)=>{const[y,m,d]=f.split('-').map(Number);return new Date(y,m-1,d||1).toLocaleDateString('es-CO',o)};
const cap=s=>s[0].toUpperCase()+s.slice(1),suma=a=>a.reduce((t,x)=>t+(+x.monto||0),0);
const nomMes=m=>cap(fd(m,{month:'long'}))+' '+m.slice(0,4),dia=f=>fd(f,{day:'numeric',month:'short'});
const digits=s=>+String(s).replace(/\D/g,'').slice(0,12);
const BASE=['Mercado','Comida por fuera','Transporte','Vivienda','Servicios públicos','Internet y celular','Salud','Educación','Deudas y créditos','Ropa','Diversión','Familia','Otros'];
let mes=hoy().slice(0,7),movs=[],progs=[],cm,cp,lm=0,lp=0,off,dlg=null;

const occ=(m=mes)=>progs.filter(p=>!p.desde||p.desde<=m).flatMap(p=>(p.frec==='quincenal'?[p.d1,p.d2]:[p.d1]).map((d,i)=>{
  const id=p.id+'_'+m+'_'+i;return{id,p,fecha:m+'-'+p2(Math.min(d||1,ult(m))),monto:p.monto,mov:movs.find(x=>x.id===id)}})).sort((a,b)=>a.fecha<b.fecha?-1:1);
const del=(c,m=mes)=>movs.filter(x=>x.clase===c&&x.fecha.slice(0,7)===m).sort((a,b)=>a.fecha<b.fecha?1:a.fecha>b.fecha?-1:(b.ts||0)-(a.ts||0));
const cats=()=>[...new Set([...BASE,...progs.concat(movs).filter(x=>x.clase==='gasto'&&x.cat).map(x=>x.cat)])];
const vacio=t=>`<p class="sub">${t}</p>`;
const ops=(t,id,n)=>`<span class="ops"><button class="lnk" data-do="ed-${t}" data-id="${esc(id)}" aria-label="Editar ${esc(n)}">Editar</button><button class="lnk" data-do="rm-${t}" data-id="${esc(id)}" aria-label="Eliminar ${esc(n)}">Eliminar</button></span>`;
const fila=x=>`<li><div><b>${esc(x.nombre||x.cat||'Ingreso')}</b><small>${esc(x.clase==='gasto'?x.cat+(x.prog?', gasto fijo':''):dia(x.fecha)+(x.prog?'':', extra'))}</small></div><span class="num">${$$(x.monto)}</span>${ops('mov',x.id,x.nombre||x.cat)}</li>`;
const filaOcc=o=>{const g=o.p.clase==='gasto',v=o.fecha<hoy();return`<li><div><b>${esc(o.p.nombre)}</b><small class="${v&&g?'late':''}">${g?(v?'Venció el ':'Vence el '):(v?'Se esperaba el ':'Llega el ')}${dia(o.fecha)}</small></div><span class="num">${$$(o.monto)}</span><button data-do="occ" data-id="${esc(o.id)}">${g?'Pagar':'Recibido'}</button></li>`};

function pinta(){
  $('mesn').textContent=nomMes(mes);
  if(!lm||!lp)return;
  const G=del('gasto'),I=del('ingreso'),O=occ(),pe=O.filter(o=>!o.mov),g=suma(G),i=suma(I),
   pg=suma(pe.filter(o=>o.p.clase==='gasto')),pi=suma(pe.filter(o=>o.p.clase==='ingreso')),fin=i+pi-g-pg,s=i-g,
   gf=suma(G.filter(x=>x.prog)),gd=g-gf,act=mes===hoy().slice(0,7),nada=!movs.length&&!progs.length;
  $('saldo').textContent=nada?'Sin registros todavía':s<0?'Has gastado '+$$(-s)+' de más':(act?'Te quedan ':mes<hoy()?'Te quedaron ':'Tendrías ')+$$(s);
  const rest=ult(mes)-+hoy().slice(8)+1;
  $('frase').textContent=nada?'Agrega tus ingresos y gastos para ver cuánto te queda cada mes.':`Recibiste ${$$(i)} y gastaste ${$$(g)}. `+(pg||pi?`Contando lo pendiente, el mes cierra en ${$$(fin)}. `:'')+(act&&fin>0?`Puedes gastar ${$$(fin/rest)} por día hasta el ${ult(mes)}.`:'');
  const tot=Math.max(i+pi,g+pg),seg=[['s1','Fijos pagados',gf],['s2','Gastos diarios',gd],['s3','Fijos por pagar',pg],['s4','Libre',Math.max(0,fin)]];
  $('reparto').innerHTML=tot?`<div class="bar" aria-hidden="true">${seg.map(x=>x[2]>0?`<i class="${x[0]}" style="width:${x[2]/tot*100}%"></i>`:'').join('')}</div><dl class="key">${seg.map(x=>`<div><dt><i class="${x[0]}"></i>${x[1]}</dt><dd class="num">${$$(x[2])}</dd></div>`).join('')}</dl>`:'';
  $('inicio').hidden=!nada;$('hist').hidden=nada;
  const by={};G.forEach(x=>by[x.cat]=(by[x.cat]||0)+x.monto);const C=Object.entries(by).sort((a,b)=>b[1]-a[1]);
  $('cats').innerHTML=C.length?C.map(([c,v])=>`<div class="cat"><div><span>${esc(c)}</span><span class="num">${$$(v)} (${Math.round(v/g*100)}\u00a0%)</span></div><div class="tr"><i style="width:${v/C[0][1]*100}%"></i></div></div>`).join(''):vacio('No hay gastos registrados en este mes.');
  $('pend').innerHTML=pe.length?`<p class="sub" style="margin-bottom:12px">Por pagar ${$$(pg)}. Por recibir ${$$(pi)}.</p><ul>${pe.map(filaOcc).join('')}</ul>`:vacio(O.length?'Todo al día: no falta nada por pagar ni por recibir.':'Aquí verás los gastos fijos por pagar y los ingresos por recibir.');
  const M=[-5,-4,-3,-2,-1,0].map(k=>mas(mes,k)).map(m=>[m,suma(del('ingreso',m)),suma(del('gasto',m))]),mx=Math.max(1,...M.flatMap(x=>[x[1],x[2]]));
  $('meses').innerHTML=M.map(([m,a,b])=>`<div class="mm"><span>${cap(fd(m,{month:'short'}).replace('.',''))}</span><div><div class="r"><i class="a" style="width:${a/mx*100}%"></i><span class="num">${$$(a)}</span></div><div class="r"><i style="width:${b/mx*100}%"></i><span class="num">${$$(b)}</span></div></div></div>`).join('');
  const v=$('fcat').value;$('fcat').innerHTML='<option value="">Todas</option>'+cats().map(c=>`<option>${esc(c)}</option>`).join('');$('fcat').value=v;if($('fcat').selectedIndex<0)$('fcat').value='';
  lista(G);
  const lp_=(c,box,tot,vac)=>{const P=progs.filter(p=>p.clase===c).sort((a,b)=>a.d1-b.d1),o=O.filter(x=>x.p.clase===c),h=o.filter(x=>x.mov),gz=c==='gasto';
   $(tot).textContent=P.length?`${$$(suma(o))} al mes. ${h.length} de ${o.length} ${gz?'pagados':'recibidos'} en ${fd(mes,{month:'long'})}.`:'';
   $(box).innerHTML=P.length?'<ul>'+P.map(p=>`<li><div><b>${esc(p.nombre)}</b><small>${gz?esc(p.cat)+', ':''}${p.frec==='quincenal'?`quincenal, días ${+p.d1} y ${+p.d2}`:`mensual, día ${+p.d1}`}</small></div><span class="num">${$$(p.monto)}</span>${ops('prog',p.id,p.nombre)}</li>${o.filter(x=>x.p===p).map(x=>x.mov?`<li style="border:0;padding-left:16px"><small>✓ ${gz?'Pagado':'Recibido'} el ${dia(x.mov.fecha)}</small><span class="num">${$$(x.mov.monto)}</span></li>`:filaOcc(x).replace('<li>','<li style="border:0;padding-left:16px">').replace(`<b>${esc(p.nombre)}</b>`,'')).join('')}`).join('')+'</ul>':vacio(vac)};
  lp_('gasto','flista','ftot','Agrega lo que pagas siempre: arriendo, servicios, internet, cuotas. Cada mes te recordará cuáles faltan.');
  lp_('ingreso','plista','itot','Agrega tu salario u otra entrada. Puede ser mensual o quincenal.');
  $('rtot').textContent=$$(i)+' en '+fd(mes,{month:'long'});
  $('ilista').innerHTML=I.length?'<ul>'+I.map(fila).join('')+'</ul>':vacio('No hay ingresos recibidos en este mes.');
}
function lista(G=del('gasto')){
  const n=s=>String(s||'').normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLowerCase(),q=n($('q').value.trim()),c=$('fcat').value,t=$('ftipo').value;
  const L=G.filter(x=>(!q||n(x.nombre+' '+x.cat).includes(q))&&(!c||x.cat===c)&&(!t||(t==='f')===!!x.prog));
  $('gtot').textContent=`${$$(suma(L))} en ${L.length} ${L.length===1?'registro':'registros'}`;
  const D={};L.forEach(x=>(D[x.fecha]??=[]).push(x));
  $('glista').innerHTML=L.length?Object.entries(D).map(([f,a])=>`<div class="day"><span>${cap(fd(f,{weekday:'long',day:'numeric',month:'long'}))}</span><span class="num">${$$(suma(a))}</span></div><ul>${a.map(fila).join('')}</ul>`).join(''):vacio(G.length?'Ningún gasto coincide con el filtro.':'No hay gastos registrados en este mes.');
}
const vista=()=>{const v=['gastos','fijos','ingresos','ajustes'].find(x=>'#'+x===location.hash)||'resumen';
  for(const x of ['resumen','gastos','fijos','ingresos','ajustes'])$('v-'+x).hidden=x!==v;$('reparto').hidden=v!=='resumen';$('hero').hidden=v==='ajustes';
  document.querySelectorAll('nav a').forEach(a=>a.hash==='#'+v?a.setAttribute('aria-current','page'):a.removeAttribute('aria-current'))};

/* avisos */
let tt;const toast=(m,undo)=>{const t=$('toast'),b=t.lastElementChild;t.firstElementChild.textContent=m;b.hidden=!undo;b.onclick=()=>{t.hidden=true;undo()};t.hidden=false;clearTimeout(tt);tt=setTimeout(()=>t.hidden=true,undo?8000:4000)};
const aviso=m=>{$('aviso').hidden=!m;$('aviso').textContent=m||''};
const falla=e=>e?.code==='quota_exceeded'?'El espacio de almacenamiento está lleno.':'No se pudo guardar. Revisa tu conexión e inténtalo de nuevo.';
const limpio=o=>{const{id,...r}=o;return r};
const borra=async(c,x,n)=>{try{await c.doc(x.id).delete();toast(n+' eliminado',()=>c.doc(x.id).set(limpio(x)).catch(e=>toast(falla(e))))}catch(e){toast(falla(e))}};

/* formularios */
const selCat=(k,v)=>{$(k+'-cat').innerHTML=cats().map(c=>`<option>${esc(c)}</option>`).join('')+'<option value="+">Nueva categoría…</option>';$(k+'-cat').value=v||'Mercado';if($(k+'-cat').selectedIndex<0)$(k+'-cat').value='Otros';$(k+'-ncat').value='';$(k+'-nc').hidden=true};
const leeCat=k=>$(k+'-cat').value==='+'?$(k+'-ncat').value.trim():$(k+'-cat').value;
const money=n=>n?nf.format(n):'';
function abreMov(d){ // d:{id?,clase,nombre,monto,cat,fecha,prog?,nuevo}
  if(!cm)return toast('Espera a que carguen tus datos');
  const g=d.clase==='gasto';dlg={t:'m',d};
  $('dm-t').textContent=d.prog&&d.nuevo?(g?'Pagar ':'Recibir ')+d.nombre:(d.nuevo?'Registrar ':'Editar ')+(g?'gasto':'ingreso');
  $('m-nl').textContent=g?'Descripción (opcional)':'De dónde viene';$('m-cl').hidden=!g;
  $('m-monto').value=money(d.monto);$('m-nombre').value=d.nombre||'';selCat('m',d.cat);
  $('m-fecha').value=d.fecha||(hoy().startsWith(mes)?hoy():mes+'-01');$('m-er').hidden=true;$('dm').showModal();$('m-monto').focus()}
function abreProg(d){
  if(!cp)return toast('Espera a que carguen tus datos');
  const g=d.clase==='gasto';dlg={t:'p',d};
  $('dp-t').textContent=(d.nuevo?'Agregar ':'Editar ')+(g?'gasto fijo':'fuente de ingreso');$('p-cl').hidden=!g;
  $('p-nombre').value=d.nombre||'';$('p-monto').value=money(d.monto);selCat('p',d.cat||'Vivienda');
  $('p-frec').value=d.frec||'mensual';$('p-d1').value=d.d1||(g?5:30);$('p-d2').value=d.d2||30;frec();$('p-er').hidden=true;$('dp').showModal();$('p-nombre').focus()}
const frec=()=>{const q=$('p-frec').value==='quincenal',g=dlg?.d.clase==='gasto';$('p-d2w').hidden=!q;$('p-ml').textContent=q?'Valor de cada quincena':'Valor al mes';$('p-d1l').textContent=q?'Primer día':g?'Día de pago':'Día en que llega'};
$('p-frec').onchange=()=>{if($('p-frec').value==='quincenal'&&+$('p-d1').value>=+$('p-d2').value){$('p-d1').value=15;$('p-d2').value=30}frec()};
for(const k of ['m','p']){$(k+'-cat').onchange=()=>{const n=$(k+'-cat').value==='+';$(k+'-nc').hidden=!n;if(n)$(k+'-ncat').focus()};
  $(k+'-monto').oninput=e=>{e.target.value=money(digits(e.target.value))}}
const envia=(k,form,col,arma)=>form.onsubmit=async e=>{e.preventDefault();const er=m=>{$(k+'-er').textContent=m;$(k+'-er').hidden=!m};
  const d=dlg.d,r=arma(d);if(typeof r==='string')return er(r);er('');const b=$(k+'-ok');if(b.disabled)return;b.disabled=true;b.textContent='Guardando…';
  try{const c=col();await(d.id?c.doc(d.id):c.doc()).set(r);form.closest('dialog').close();
   toast(k==='m'&&r.fecha.slice(0,7)!==mes?'Guardado en '+nomMes(r.fecha.slice(0,7)).toLowerCase():'Guardado')}catch(x){er(falla(x))}
  b.disabled=false;b.textContent='Guardar'};
envia('m',$('fm'),()=>cm,d=>{const g=d.clase==='gasto',monto=digits($('m-monto').value),nombre=$('m-nombre').value.trim(),cat=leeCat('m'),fecha=$('m-fecha').value;
  if(!monto)return'Escribe el valor.';if(!g&&!nombre)return'Escribe de dónde viene el ingreso.';if(g&&!cat)return'Escribe el nombre de la categoría.';if(!/^\d{4}-\d\d-\d\d$/.test(fecha))return'Elige la fecha.';
  return{clase:d.clase,monto,nombre,fecha,ts:d.ts||Date.now(),...(g&&{cat}),...(d.prog&&{prog:d.prog})}});
envia('p',$('fp'),()=>cp,d=>{const g=d.clase==='gasto',monto=digits($('p-monto').value),nombre=$('p-nombre').value.trim(),cat=leeCat('p'),q=$('p-frec').value==='quincenal',d1=+$('p-d1').value,d2=+$('p-d2').value,ok=x=>Number.isInteger(x)&&x>=1&&x<=31;
  if(!nombre)return'Escribe el nombre.';if(!monto)return'Escribe el valor.';if(g&&!cat)return'Escribe el nombre de la categoría.';if(!ok(d1)||q&&!ok(d2))return'El día debe estar entre 1 y 31.';if(q&&d1>=d2)return'El segundo día debe ser posterior al primero.';
  return{clase:d.clase,nombre,monto,frec:q?'quincenal':'mensual',d1,...(q&&{d2}),...(g&&{cat}),desde:d.desde||mes}});
for(const d of [$('dm'),$('dp')])d.onclose=()=>{dlg=null};
document.addEventListener('click',e=>{const b=e.target.closest('button');if(!b)return;if('x'in b.dataset)return b.closest('dialog').close();
  const{do:a,c,id}=b.dataset;
  if(a==='mov')abreMov({clase:c,nuevo:1});
  if(a==='prog')abreProg({clase:c,nuevo:1});
  if(a==='occ'){const o=occ().find(x=>x.id===id);if(o)abreMov({id:o.id,clase:o.p.clase,nombre:o.p.nombre,monto:o.p.monto,cat:o.p.cat,prog:o.p.id,nuevo:1,fecha:hoy().startsWith(mes)?hoy():o.fecha})}
  const m=movs.find(x=>x.id===id),p=progs.find(x=>x.id===id);
  if(a==='ed-mov'&&m)abreMov(m);if(a==='rm-mov'&&m)borra(cm,m,m.nombre||m.cat);
  if(a==='ed-prog'&&p)abreProg(p);if(a==='rm-prog'&&p)borra(cp,p,p.nombre)});
$('q').oninput=$('fcat').onchange=$('ftipo').onchange=()=>lista();
const ir=k=>{mes=mas(mes,k);escucha()};$('ant').onclick=()=>ir(-1);$('sig').onclick=()=>ir(1);
addEventListener('hashchange',vista);

/* servidor */
async function api(ruta,b={}){
  let r;try{r=await fetch('/api/'+ruta,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(b)})}catch{throw Object.assign(new Error('Sin conexión a internet.'),{red:1})}
  const j=await r.json().catch(()=>({}));if(!r.ok)throw Object.assign(new Error(j.error||'El servidor no respondió. Inténtalo de nuevo.'),{st:r.status,red:r.status>=502&&!j.error});return j}

/* datos: se guardan primero en el teléfono y luego se envían al servidor */
let D={m:{},p:{}},cola=[],oy=[],ses=null,ocup=false,otra=false;
try{const x=JSON.parse(localStorage.fin||'null');if(x){D=x.D;cola=x.cola}ses=JSON.parse(localStorage.yo||'null')}catch{}
const guardaL=()=>{localStorage.fin=JSON.stringify({D,cola})};
const pon=o=>{if(o.d)D[o.c][o.id]=o.d;else delete D[o.c][o.id]},avisa=()=>oy.forEach(f=>f());
const cambia=ops=>{const antes=JSON.stringify(D),n=cola.length;ops.forEach(pon);cola.push(...ops);
  try{guardaL()}catch(e){D=JSON.parse(antes);cola.length=n;throw e}avisa();sinc()};
const nid=()=>Array.from(crypto.getRandomValues(new Uint8Array(12)),b=>p2(b.toString(16))).join('');
const col=(c,w=[])=>({where:(f,o,v)=>col(c,[...w,[f,o,v]]),
  onSnapshot(f){const g=()=>f({docs:Object.entries(D[c]).filter(([,x])=>w.every(([k,o,v])=>o==='>='?x[k]>=v:x[k]<v)).map(([id,x])=>({id,data:()=>x}))});oy.push(g);g();return()=>oy.splice(oy.indexOf(g),1)},
  doc:(id=nid())=>({async set(d){cambia([{c,id,d}])},async delete(){cambia([{c,id,d:null}])}})});
const red=m=>{$('red').hidden=!m;$('red').textContent=m||''};
async function sinc(){
  if(ocup)return void(otra=true);if(!ses||ses.debeCambiar)return;ocup=true;
  try{do{otra=false;const env=cola.slice(0,500),r=await api('sync',{ops:env});cola.splice(0,env.length);D=r.datos;cola.forEach(pon);guardaL();avisa();
      if(r.malos)toast(r.malos+' registros no se guardaron porque tenían datos no válidos')}while(cola.length||otra);red('')}
  catch(e){if(e.st===401)puerta('f-ent');else red((cola.length?`${cola.length} ${cola.length===1?'cambio guardado':'cambios guardados'} en este teléfono, por enviar. `:'')+(e.red?'Sin conexión: los datos pueden no estar al día.':e.message))}
  ocup=false}
addEventListener('online',sinc);document.addEventListener('visibilitychange',()=>document.hidden||sinc());setInterval(()=>{if(cola.length||!$('red').hidden)sinc()},3e4);
function escucha(){off?.();lm=lp=1;off=cm.where('fecha','>=',mas(mes,-5)+'-01').where('fecha','<',mas(mes,2)+'-01').onSnapshot(s=>{movs=s.docs.map(d=>({...d.data(),id:d.id}));pinta()})}

/* sesión */
const puerta=f=>{$('app').hidden=true;$('puerta').hidden=false;document.querySelectorAll('dialog[open]').forEach(d=>d.close());for(const x of ['f-ent','f-ped','f-res','f-ini'])$(x).hidden=x!==f;$(f).querySelector('input').focus()};
const ponYo=y=>{ses=y;try{localStorage.yo=JSON.stringify(y)}catch{}ajustes()};
let listo=false;
function entra(y){ponYo(y);if(y.debeCambiar)return puerta('f-ini');$('puerta').hidden=true;$('app').hidden=false;
  if(!listo){listo=true;cm=col('m');cp=col('p');cp.onSnapshot(s=>{progs=s.docs.map(d=>({...d.data(),id:d.id}));pinta()});escucha()}
  vista();sinc()}
const forma=(id,f)=>$(id).onsubmit=async e=>{e.preventDefault();const p=$(id).querySelector('.er'),b=$(id).querySelector('button:not([type=button])');if(b.disabled)return;p.hidden=true;b.disabled=true;
  try{await f();$(id).querySelectorAll('[type=password]').forEach(x=>x.value='')}catch(x){p.textContent=x.message;p.hidden=false}b.disabled=false};
const V=i=>$(i).value,iguales=(a,b)=>{if(V(a)!==V(b))throw new Error('Las dos contraseñas nuevas no coinciden.')};
forma('f-ent',async()=>{const y=await api('entrar',{usuario:V('e-u'),clave:V('e-c')});entra(y)});
forma('f-ini',async()=>{iguales('i-n','i-r');entra(await api('clave',{actual:V('i-a'),nueva:V('i-n')}))});
forma('f-ped',async()=>{await api('restablecer/pedir',{usuario:V('r-u')});$('s-u').value=V('r-u');puerta('f-res');$('s-k').focus()});
forma('f-res',async()=>{entra(await api('restablecer',{usuario:V('s-u'),codigo:V('s-k'),nueva:V('s-n')}));$('s-k').value='';toast('Contraseña cambiada')});
forma('f-cla',async()=>{iguales('c-n','c-r');ponYo(await api('clave',{actual:V('c-a'),nueva:V('c-n')}));toast('Contraseña cambiada. Se cerró la sesión en otros equipos')});
forma('f-cor',async()=>{await api('correo',{correo:V('o-m'),actual:V('o-a')});$('f-ver').hidden=false;$('o-k').focus();toast('Código enviado')});
forma('f-ver',async()=>{ponYo(await api('correo/verificar',{codigo:V('o-k')}));$('f-ver').hidden=true;$('o-k').value=$('o-m').value='';toast('Correo verificado')});
forma('f-rec',async()=>{const r=await api('recuperacion',{actual:V('k-a')});$('k-cod').textContent=r.codigo;$('k-ver').hidden=false;ponYo({...ses,recuperacion:true})});
document.querySelectorAll('[data-ir]').forEach(b=>b.onclick=()=>puerta(b.dataset.ir));

/* ajustes */
const cuando=t=>new Date(t).toLocaleString('es-CO',{day:'numeric',month:'long',hour:'numeric',minute:'2-digit'});
function ajustes(){if(!ses)return;const d=ses.drive;$('a-usu').textContent=ses.usuario;
  $('d-est').textContent=!d.listo?'La copia automática todavía no está configurada en el servidor. Mientras tanto, usa la copia manual.':d.error||(d.conectado?'Conectado. Se guarda una copia cada día que haya cambios. '+(d.ultima?'Última copia: '+cuando(d.ultima)+'.':'Aún no hay copias.'):'Conéctalo para guardar una copia automática cada día. La app solo puede ver los archivos que ella crea.');
  $('d-con').hidden=!d.listo||d.conectado&&!d.error;for(const i of ['d-cop','d-lis','d-qui'])$(i).hidden=!d.listo||!d.conectado;
  $('a-cor').textContent=!ses.envio?'El envío de correos todavía no está configurado en el servidor. Mientras tanto, usa el código de recuperación.':ses.correo?'Correo verificado: '+ses.correo+'. Ahí llegan los códigos para restablecer la contraseña.':'Verifica un correo para poder restablecer tu contraseña si la olvidas.';$('f-cor').hidden=!ses.envio;
  $('a-rec').textContent=ses.recuperacion?'Ya tienes un código activo. Si creas otro, el anterior deja de servir.':'Te permite entrar si olvidas la contraseña, incluso sin correo.'}
const acc=(id,f)=>$(id).onclick=async()=>{const b=$(id);b.disabled=true;try{await f()}catch(e){if(e.name!=='AbortError')toast(e.message)}b.disabled=false};
acc('d-con',async()=>{location.href=(await api('drive/conectar')).url});
acc('d-cop',async()=>{await sinc();ponYo(await api('drive/copiar'));toast('Copia guardada en Drive')});
acc('d-qui',async()=>{ponYo(await api('drive/quitar'));$('d-ul').innerHTML='';toast('Drive desconectado. Las copias siguen en tu Drive')});
acc('d-lis',async()=>{const{files}=await api('drive/copias');$('d-ul').innerHTML=files.map(f=>`<li><b>${esc(f.name)}</b><button data-copia="${esc(f.id)}">Restaurar</button></li>`).join('')||vacio('No hay copias en Drive.')});
$('d-ul').onclick=async e=>{const b=e.target.closest('[data-copia]');if(!b)return;b.disabled=true;try{restaura(await api('drive/leer',{id:b.dataset.copia}))}catch(x){toast(x.message)}b.disabled=false};
function restaura(j){ // agrega y reemplaza; nunca borra lo que ya está
  if(j?.app!=='mis-finanzas'||!j.datos)throw new Error('Ese archivo no es una copia de Mis finanzas.');
  const previo=structuredClone(D),ops=['m','p'].flatMap(c=>Object.entries(j.datos[c]||{}).filter(([,d])=>d&&typeof d==='object'&&Number.isFinite(d.monto)&&typeof(c==='m'?d.fecha:d.desde)==='string').map(([id,d])=>({c,id,d})));
  if(!ops.length)throw new Error('La copia no tiene registros.');cambia(ops);
  toast(ops.length+' registros restaurados',()=>cambia(ops.map(o=>({c:o.c,id:o.id,d:previo[o.c][o.id]??null}))))}
const archivo=(ext,t)=>new File([JSON.stringify({app:'mis-finanzas',version:1,fecha:new Date().toISOString(),datos:D})],`mis-finanzas-${hoy()}.${ext}`,{type:t});
const baja=(n,b)=>{const a=document.createElement('a');a.href=URL.createObjectURL(b);a.download=n;a.click();setTimeout(()=>URL.revokeObjectURL(a.href),6e4)};
$('b-comp').hidden=!navigator.canShare?.({files:[new File(['x'],'x.txt',{type:'text/plain'})]});
acc('b-comp',async()=>navigator.share({files:[archivo('txt','text/plain')],title:'Copia de Mis finanzas'}));
acc('b-baj',async()=>{const f=archivo('json','application/json');baja(f.name,f)});
acc('b-csv',async()=>{const q=x=>'"'+String(x??'').replace(/^[=+@-]/,"'$&").replace(/"/g,'""')+'"';
  baja('mis-finanzas.csv',new Blob(['\ufeff'+[['Fecha','Tipo','Categoría','Descripción','Fijo','Valor'],...Object.values(D.m).sort((a,b)=>a.fecha<b.fecha?-1:1).map(x=>[x.fecha,x.clase==='gasto'?'Gasto':'Ingreso',x.cat,x.nombre,x.prog?'Sí':'No'].map(q).concat(+x.monto))].map(r=>r.join(';')).join('\r\n')],{type:'text/csv'}))});
$('b-rest').onclick=()=>$('arch').click();
$('arch').onchange=async e=>{const f=e.target.files[0];e.target.value='';if(!f)return;let j;try{j=JSON.parse(await f.text())}catch{return toast('Ese archivo no es una copia de Mis finanzas.')}try{restaura(j)}catch(x){toast(x.message)}};
acc('b-salir',async()=>{await sinc();if(cola.length)throw new Error('Hay cambios sin enviar. Conéctate a internet antes de cerrar sesión.');await api('salir');localStorage.removeItem('fin');localStorage.removeItem('yo');location.replace('/')});

/* instalación */
let inst;const pwa=()=>matchMedia('(display-mode:standalone)').matches||navigator.standalone;
$('a-inst').hidden=pwa();$('a-como').textContent=/iPhone|iPad/.test(navigator.userAgent)?'En Safari, toca Compartir y luego «Agregar a inicio».':'Si no ves el botón, abre el menú ⋮ de Chrome y toca «Instalar app» o «Agregar a pantalla principal».';
addEventListener('beforeinstallprompt',e=>{e.preventDefault();inst=e;$('b-inst').hidden=false});addEventListener('appinstalled',()=>$('a-inst').hidden=true);
$('b-inst').onclick=async()=>{if(!inst)return;inst.prompt();await inst.userChoice;inst=null;$('b-inst').hidden=true};
navigator.serviceWorker?.register('/sw.js').catch(()=>{});navigator.storage?.persist?.().catch(()=>{});

(async()=>{
  const h=location.hash;if(h==='#drive-ok'||h==='#drive-error'){history.replaceState(null,'','#ajustes');toast(h==='#drive-ok'?'Google Drive conectado':'No se pudo conectar Google Drive')}
  $('mesn').textContent=nomMes(mes);
  if(ses&&!ses.debeCambiar)entra(ses); // abre de inmediato con lo guardado, incluso sin internet
  try{const y=await api('yo');listo?ponYo(y):entra(y)}catch(e){if(e.st===401)puerta('f-ent');else if(!listo){puerta('f-ent');toast(e.message)}}
})();
}
