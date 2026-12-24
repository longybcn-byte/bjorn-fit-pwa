"use strict";
/* Björn Fit PWA v0.5.0 — datos locales en este dispositivo, sin cuentas ni servidor. */
const {recipes: RECIPES, exercises: EXERCISES} = window.BF_DATA;
const recipeById = id => RECIPES.find(r => r.id === id);
const exerciseById = id => EXERCISES.find(e => e.id === id);
const LS_KEY = "bjornfit-pwa-v1";
const $ = (s, el=document) => el.querySelector(s);
const esc = s => String(s ?? "").replace(/[&<>"']/g, c => ({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
const fmt = (n, d=0) => Number(n||0).toLocaleString("es-ES",{minimumFractionDigits:d,maximumFractionDigits:d});
const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2,8);
const todayStr = (d=new Date()) => d.getFullYear()+"-"+String(d.getMonth()+1).padStart(2,"0")+"-"+String(d.getDate()).padStart(2,"0");
const addDays = (s,n) => { const d=new Date(s+"T12:00:00"); d.setDate(d.getDate()+n); return todayStr(d); };
const DAY_NAMES=["domingo","lunes","martes","miércoles","jueves","viernes","sábado"];
const dayLabel = s => { const d=new Date(s+"T12:00:00"); return DAY_NAMES[d.getDay()]+" "+d.getDate()+"/"+(d.getMonth()+1); };

const ACTIVITIES=[["Sedentario",1.2],["Ligero (1-3 días/semana)",1.375],["Moderado (3-5 días/semana)",1.55],["Activo (6-7 días/semana)",1.725],["Muy activo / trabajo físico",1.9]];
const DIETS=[["omnivora","Omnívora"],["vegetariana","Vegetariana"],["vegana","Vegana"],["pescetariana","Pescetariana"],["sin_gluten","Sin gluten"],["sin_lactosa","Sin lactosa"]];

function defaultWorkoutDays(){
  const ex=(id,sets,reps,rest)=>({exerciseId:id,sets,reps,rest});
  return [
    {id:uid(),name:"Día 1 · Empuje",exercises:[ex("press-banca",4,8,120),ex("press-inclinado-mancuernas",3,10,90),ex("press-militar",3,8,90),ex("elevaciones-laterales",3,14,60),ex("extension-triceps-polea",3,12,60)]},
    {id:uid(),name:"Día 2 · Pierna",exercises:[ex("sentadilla",4,6,150),ex("prensa",3,10,120),ex("peso-muerto-rumano",3,8,120),ex("curl-femoral",3,12,60),ex("gemelos",4,14,60)]},
    {id:uid(),name:"Día 3 · Tirón",exercises:[ex("dominadas",4,8,120),ex("remo-barra",3,8,120),ex("remo-polea",3,12,90),ex("curl-biceps",3,12,60),ex("curl-martillo",3,12,60)]},
    {id:uid(),name:"Día 4 · Glúteo y core",exercises:[ex("hip-thrust",4,10,120),ex("zancadas",3,10,90),ex("extension-cuadriceps",3,14,60),ex("puente-gluteo",3,14,60),ex("plancha",3,45,60)]}
  ];
}
function defaultState(){
  return {version:1,onboarded:false,
    profile:{name:"",sex:"female",age:35,height:165,weight:65,activity:1.55,adjust:-10,protein:2.0,fat:0.8,diet:"omnivora",avoid:"",meals:4,model:"female"},
    photo:null,plan:null,foodLog:[],shopping:[],workoutDays:defaultWorkoutDays(),sessions:[],weights:[],activeSession:null};
}
let S;
try{ S = Object.assign(defaultState(), JSON.parse(localStorage.getItem(LS_KEY)||"null")||{}); }
catch(e){ S = defaultState(); }
S.profile = Object.assign(defaultState().profile, S.profile||{});
function save(){ try{ localStorage.setItem(LS_KEY, JSON.stringify(S)); }catch(e){ toast("No se pudo guardar: almacenamiento lleno. Exporta una copia."); } }

/* Harris-Benedict revisada (Roza y Shizgal, 1984), igual que la app Android */
function nutrition(p=S.profile){
  const bmr = p.sex==="male" ? 88.362+13.397*p.weight+4.799*p.height-5.677*p.age
                             : 447.593+9.247*p.weight+3.098*p.height-4.330*p.age;
  const tdee=bmr*p.activity, target=tdee*(1+p.adjust/100);
  const protein=p.weight*p.protein, fat=p.weight*p.fat;
  const remaining=target-protein*4-fat*9;
  const carbs=Math.max(0,remaining/4), warnings=[];
  if(p.adjust<-20) warnings.push("Déficit agresivo: revisa si un ajuste más gradual encaja mejor contigo.");
  if(target<bmr) warnings.push("El objetivo queda por debajo del BMR estimado; úsalo solo con criterio y seguimiento profesional si tienes dudas.");
  if(p.protein<1.2||p.protein>2.6) warnings.push("La proteína está fuera del rango habitual de esta app (1,2-2,6 g/kg).");
  if(remaining<0) warnings.push("Proteína y grasa ya superan las calorías objetivo. Reduce grasa/proteína o aumenta el objetivo.");
  if(p.age<18) warnings.push("En menores, estos objetivos deben revisarlos un profesional sanitario o nutricionista.");
  return {bmr,tdee,target,protein,fat,carbs,warnings};
}
function eligibleRecipes(meal){
  const avoid=S.profile.avoid.toLowerCase().split(",").map(x=>x.trim()).filter(Boolean);
  let list=RECIPES.filter(r=>r.meal===meal);
  const diet=S.profile.diet;
  if(diet!=="omnivora"){ const f=list.filter(r=>r.tags.includes(diet)); if(f.length) list=f; }
  const f2=list.filter(r=>!avoid.some(a=>(r.name+" "+r.ingredients.join(" ")).toLowerCase().includes(a)));
  return f2.length?f2:list;
}
function slotsFor(meals){
  if(meals<=3) return ["Desayuno","Comida","Cena"];
  if(meals===4) return ["Desayuno","Comida","Snack","Cena"];
  return ["Desayuno","Snack","Comida","Snack","Cena"];
}
const SLOT_W={Desayuno:.25,Comida:.35,Cena:.30,Snack:.10};
function servingFor(recipe,slot){
  const slots=slotsFor(S.profile.meals), total=slots.reduce((a,s)=>a+SLOT_W[s],0);
  const slotKcal=nutrition().target*SLOT_W[slot]/total;
  return Math.round(Math.min(1.8,Math.max(.5,slotKcal/recipe.kcal))*20)/20;
}
function generatePlan(){
  const start=todayStr(), slots=slotsFor(S.profile.meals), days=[];
  for(let d=0;d<7;d++){
    const used={};
    days.push({date:addDays(start,d),meals:slots.map((slot,i)=>{
      const list=eligibleRecipes(slot);
      let idx=(d*2+i)%list.length, r=list[idx];
      if(used[r.id]&&list.length>1){ idx=(idx+1)%list.length; r=list[idx]; }
      used[r.id]=1;
      return {slot,recipeId:r.id,serving:servingFor(r,slot),consumed:false};
    })});
  }
  S.plan={weekStart:start,days};
}
function ensurePlan(){
  if(!S.plan||!S.plan.days||todayStr()>S.plan.days[6].date) generatePlan();
}
function planDay(date){ ensurePlan(); return S.plan.days.find(d=>d.date===date)||null; }
function mealMacros(m){ const r=recipeById(m.recipeId); if(!r) return {kcal:0,protein:0,carbs:0,fat:0};
  return {kcal:r.kcal*m.serving,protein:r.protein*m.serving,carbs:r.carbs*m.serving,fat:r.fat*m.serving}; }
function consumedToday(){
  const t=todayStr(), day=planDay(t); let a={kcal:0,protein:0,carbs:0,fat:0};
  if(day) day.meals.filter(m=>m.consumed).forEach(m=>{const x=mealMacros(m);for(const k in a)a[k]+=x[k];});
  S.foodLog.filter(f=>f.date===t).forEach(f=>{a.kcal+=f.kcal;a.protein+=f.protein;a.carbs+=f.carbs;a.fat+=f.fat;});
  return a;
}
/* Lista de la compra */
function parseIngredient(line,serving){
  let m=line.match(/^([\d]+(?:[.,][\d]+)?)\s*(g|ml|kg|l)\s+(.+)$/i);
  if(m){ let qty=parseFloat(m[1].replace(",","."))*serving, unit=m[2].toLowerCase();
    if(unit==="kg"){qty*=1000;unit="g";} if(unit==="l"){qty*=1000;unit="ml";}
    return {name:m[3].trim(),qty,unit}; }
  m=line.match(/^([\d]+(?:[.,][\d]+)?)\s+(.+)$/);
  if(m) return {name:m[2].trim(),qty:parseFloat(m[1].replace(",","."))*serving,unit:"ud"};
  return {name:line.trim(),qty:0,unit:""};
}
function categoryOf(name){
  const n=name.toLowerCase();
  if(/pollo|pavo|ternera|huevo|salmón|merluza|atún|tofu|tempeh|yogur|queso|leche|claras|fiambre/.test(n)) return "Proteína y lácteos";
  if(/arroz|pasta|avena|pan|quinoa|cuscús|fideos|granola|pita|patata|boniato|lentejas|garbanzos/.test(n)) return "Despensa";
  if(/aceite|miel|tahini|nueces|cacahuete|proteína|curry|cúrcuma|pimentón|soja|limón/.test(n)) return "Condimentos y extras";
  return "Fruta y verdura";
}
function regenerateShopping(){
  ensurePlan();
  const agg={};
  S.plan.days.forEach(day=>day.meals.forEach(m=>{
    const r=recipeById(m.recipeId); if(!r) return;
    r.ingredients.forEach(line=>{
      const p=parseIngredient(line,m.serving);
      const key=p.name.toLowerCase()+"|"+p.unit;
      if(!agg[key]) agg[key]={id:uid(),key,name:p.name,qty:0,unit:p.unit,cat:categoryOf(p.name),bought:false,manual:false};
      agg[key].qty+=p.qty;
    });
  }));
  const prev={}; S.shopping.filter(i=>!i.manual).forEach(i=>prev[i.key]=i.bought);
  const manual=S.shopping.filter(i=>i.manual);
  S.shopping=Object.values(agg).map(i=>({...i,bought:!!prev[i.key]})).concat(manual);
  save();
}
function qtyLabel(i){
  if(!i.qty) return "al gusto";
  if(i.unit==="g"&&i.qty>=1000) return fmt(i.qty/1000,2)+" kg";
  if(i.unit==="ml"&&i.qty>=1000) return fmt(i.qty/1000,2)+" l";
  return fmt(Math.round(i.qty))+" "+i.unit;
}
const PHOTO_EXERCISES=new Set(["press-banca", "press-inclinado-mancuernas", "aperturas-polea", "press-militar", "elevaciones-laterales", "fondos", "extension-triceps-polea", "dominadas", "remo-barra", "remo-polea", "peso-muerto-rumano", "curl-biceps", "curl-martillo", "sentadilla", "prensa", "zancadas", "extension-cuadriceps", "curl-femoral", "hip-thrust", "gemelos", "plancha", "crunch-polea", "press-pierna-mancuerna", "remo-mancuerna", "flexiones", "puente-gluteo"]);
function exerciseImage(e){
  /* v0.4: los 26 ejercicios tienen foto fotorrealista masculina y femenina generada con IA y revisada. */
  if(PHOTO_EXERCISES.has(e.id)) return e.images[S.profile.model]||e.images.common;
  return e.images.common;
}

let tab="hoy", nutritionView="plan", trainingView="dias";
function toast(msg){ const t=$("#toast"); t.textContent=msg; t.hidden=false; clearTimeout(t._h); t._h=setTimeout(()=>t.hidden=true,2600); }
function avatarHtml(size){ return S.photo?`<img class="avatar" style="width:${size}px;height:${size}px" src="${S.photo}" alt="Foto de perfil">`
  :`<div class="avatar avatar-ph" style="width:${size}px;height:${size}px" aria-hidden="true">👤</div>`; }
function macroChips(m){ return `<div class="macro"><span class="chip"><b>${fmt(m.kcal)}</b> kcal</span><span class="chip">Proteína <b>${fmt(m.protein)} g</b></span><span class="chip">Hidratos <b>${fmt(m.carbs)} g</b></span><span class="chip">Grasa <b>${fmt(m.fat)} g</b></span></div>`; }
function mealCard(m,date,idx,showCheck){
  const r=recipeById(m.recipeId); if(!r) return "";
  return `<div class="card ${m.consumed?"done":""}">
    <img class="meal-img" src="${r.image}" alt="Foto del plato: ${esc(r.name)}" loading="lazy">
    <div class="row" style="margin-top:10px">
      ${showCheck?`<input type="checkbox" class="check" ${m.consumed?"checked":""} onchange="toggleMeal('${date}',${idx},this.checked)" aria-label="Marcar consumida">`:""}
      <div class="grow"><h3 class="strike">${esc(m.slot)} · ${esc(r.name)}</h3>
      <div class="small-text">${r.minutes} min · ración ×${fmt(m.serving,2)}</div>${macroChips(mealMacros(m))}</div>
    </div>
    <div class="row" style="margin-top:10px">
      <button class="secondary small" onclick="showRecipe('${r.id}',${m.serving})">Ver receta</button>
      <button class="secondary small" onclick="swapMeal('${date}',${idx})">Cambiar</button>
    </div></div>`;
}
function showRecipe(id,serving=1){
  const r=recipeById(id); if(!r) return;
  openSheet(`<img class="hero" src="${r.image}" alt="">
    <h2>${esc(r.name)}</h2><p class="sub">${esc(r.meal)} · ${r.minutes} min · ración ×${fmt(serving,2)}</p>
    ${macroChips({kcal:r.kcal*serving,protein:r.protein*serving,carbs:r.carbs*serving,fat:r.fat*serving})}
    <h3 style="margin-top:16px">Ingredientes</h3><ul>${r.ingredients.map(i=>`<li>${esc(scaleIngredient(i,serving))}</li>`).join("")}</ul>
    <h3>Preparación</h3><p>${esc(r.instructions)}</p>
    <button class="secondary" onclick="closeSheet()">Cerrar</button>`);
}
function scaleIngredient(line,serving){
  if(serving===1) return line;
  const p=parseIngredient(line,serving);
  return p.qty?`${qtyLabel(p)} ${p.name}`:line;
}
function openSheet(html){ const o=$("#overlay"); o.innerHTML=`<div class="sheet">${html}</div>`; o.hidden=false; o.scrollTop=0; }
function closeSheet(){ $("#overlay").hidden=true; $("#overlay").innerHTML=""; }
$("#overlay").addEventListener("click",e=>{ if(e.target.id==="overlay") closeSheet(); });
function toggleMeal(date,idx,val){ const d=planDay(date); if(d){d.meals[idx].consumed=val;save();render();} }
function swapMeal(date,idx){
  const d=planDay(date); if(!d) return; const m=d.meals[idx];
  const list=eligibleRecipes(m.slot); let i=list.findIndex(r=>r.id===m.recipeId);
  const next=list[(i+1)%list.length]; m.recipeId=next.id; m.serving=servingFor(next,m.slot); m.consumed=false;
  save(); render(); toast("Receta cambiada");
}
function coachTip(){
  const n=nutrition(), c=consumedToday(), left=n.target-c.kcal, t=todayStr();
  const trained=S.sessions.some(s=>s.date===t);
  if(left<0) return "Hoy ya superas el objetivo calórico estimado. Sin drama: cena ligera, paseo y mañana seguimos.";
  if(c.protein<n.protein*0.5) return `Vas bajo de proteína: te faltan unos ${fmt(n.protein-c.protein)} g. Prioriza la próxima comida rica en proteína.`;
  if(!trained) return "Aún no hay entreno registrado hoy. Si toca, empieza con el primer ejercicio: el resto sale solo.";
  return "Buen ritmo hoy. Mantén el plan, hidrátate y prepara la comida de mañana.";
}
function viewHoy(){
  const n=nutrition(), c=consumedToday(), day=planDay(todayStr());
  const pct=Math.min(100,n.target?c.kcal/n.target*100:0);
  const wd=S.workoutDays[(new Date().getDay()+6)%7 % Math.max(1,S.workoutDays.length)];
  return `<div class="row">${avatarHtml(58)}<div class="grow"><h1>Hola${S.profile.name?", "+esc(S.profile.name):""} 👋</h1>
    <p class="sub" style="margin:0">${dayLabel(todayStr())} · Björn Fit</p></div></div>
  <div class="card" style="margin-top:14px"><div class="row"><div class="grow">
    <div class="small-text">Consumido / objetivo</div><div class="big">${fmt(c.kcal)} <span class="small-text">/ ${fmt(n.target)} kcal</span></div></div>
    <div style="text-align:right"><div class="small-text">Restante</div><div class="big" style="color:var(--accent2)">${fmt(Math.max(0,n.target-c.kcal))}</div></div></div>
    <div class="progress"><div style="width:${pct}%"></div></div>
    ${macroChips({kcal:c.kcal,protein:c.protein,carbs:c.carbs,fat:c.fat})}
    <p class="small-text">Objetivo: proteína ${fmt(n.protein)} g · hidratos ${fmt(n.carbs)} g · grasa ${fmt(n.fat)} g</p></div>
  <div class="info">💬 <b>Coach:</b> ${esc(coachTip())}</div>
  <h2>Comidas de hoy</h2>
  ${day?day.meals.map((m,i)=>mealCard(m,day.date,i,true)).join(""):"<p>Sin plan.</p>"}
  <div class="card"><h3>Añadir comida manual</h3>
    <label>Nombre</label><input id="fl-name" placeholder="Ej.: yogur con nueces">
    <div class="grid2"><div><label>kcal</label><input id="fl-kcal" type="number" inputmode="decimal" min="0"></div>
    <div><label>Proteína (g)</label><input id="fl-p" type="number" inputmode="decimal" min="0"></div>
    <div><label>Hidratos (g)</label><input id="fl-c" type="number" inputmode="decimal" min="0"></div>
    <div><label>Grasa (g)</label><input id="fl-f" type="number" inputmode="decimal" min="0"></div></div>
    <button style="margin-top:12px" onclick="addFood()">Añadir</button>
    ${S.foodLog.filter(f=>f.date===todayStr()).map(f=>`<div class="row" style="margin-top:10px"><div class="grow">${esc(f.name)} <span class="small-text">${fmt(f.kcal)} kcal</span></div>
      <button class="secondary small" onclick="delFood('${f.id}')">Borrar</button></div>`).join("")}
  </div>
  <h2>Entreno de hoy</h2>
  ${wd?`<div class="card"><h3>${esc(wd.name)}</h3><p class="sub">${wd.exercises.length} ejercicios</p>
    <button onclick="startSession('${wd.id}')">Empezar sesión</button></div>`:""}
  <p class="small-text">Tus datos viven solo en este iPhone/navegador. Exporta una copia desde Perfil de vez en cuando.</p>`;
}
function addFood(){
  const v=id=>parseFloat(($("#"+id).value||"0").replace(",","."))||0;
  const name=$("#fl-name").value.trim()||"Comida manual";
  S.foodLog.push({id:uid(),date:todayStr(),name,kcal:v("fl-kcal"),protein:v("fl-p"),carbs:v("fl-c"),fat:v("fl-f")});
  save(); render(); toast("Comida añadida");
}
function delFood(id){ S.foodLog=S.foodLog.filter(f=>f.id!==id); save(); render(); }
function viewNutricion(){
  ensurePlan();
  let h=`<h1>Nutrición</h1><p class="sub">Plan semanal según tu objetivo y preferencias.</p>
  <div class="seg"><button class="${nutritionView==="plan"?"active":""}" onclick="nutritionView='plan';render()">Plan semanal</button>
  <button class="${nutritionView==="recetas"?"active":""}" onclick="nutritionView='recetas';render()">Recetas</button>
  <button class="${nutritionView==="compra"?"active":""}" onclick="nutritionView='compra';render()">Compra</button></div>`;
  if(nutritionView==="plan"){
    h+=`<div class="row" style="margin:14px 0"><button class="secondary small" onclick="generatePlan();save();render();toast('Plan regenerado')">Regenerar plan</button></div>`;
    S.plan.days.forEach(day=>{
      const tot=day.meals.reduce((a,m)=>a+mealMacros(m).kcal,0);
      h+=`<div class="day-head"><h2 style="margin:0;text-transform:capitalize">${dayLabel(day.date)}${day.date===todayStr()?" · hoy":""}</h2><span class="chip"><b>${fmt(tot)}</b> kcal</span></div>`;
      h+=day.meals.map((m,i)=>mealCard(m,day.date,i,day.date===todayStr())).join("");
    });
  } else if(nutritionView==="recetas"){
    h+=`<div style="height:12px"></div>`+RECIPES.map(r=>`<div class="card"><div class="row">
      <img class="thumb" src="${r.image}" alt="" loading="lazy"><div class="grow"><h3>${esc(r.name)}</h3>
      <div class="small-text">${esc(r.meal)} · ${r.minutes} min · ${fmt(r.kcal)} kcal · P ${fmt(r.protein)} g</div></div>
      <button class="secondary small" onclick="showRecipe('${r.id}',1)">Ver</button></div></div>`).join("");
  } else h+=viewCompra();
  return h;
}
function viewCompra(){
  const cats=[...new Set(S.shopping.map(i=>i.cat))];
  let h=`<div class="row" style="margin:14px 0;flex-wrap:wrap">
    <button class="secondary small" onclick="regenerateShopping();render();toast('Lista regenerada')">Generar desde el plan</button>
    <button class="secondary small" onclick="shareShopping()">Compartir / copiar</button>
    <button class="secondary small" onclick="clearBought()">Quitar comprados</button></div>`;
  if(!S.shopping.length) h+=`<div class="card">Lista vacía. Pulsa «Generar desde el plan».</div>`;
  cats.forEach(cat=>{
    h+=`<h2>${esc(cat)}</h2>`;
    S.shopping.filter(i=>i.cat===cat).forEach(i=>{
      h+=`<div class="card ${i.bought?"done":""}" style="padding:10px 14px"><div class="row">
        <input type="checkbox" class="check" ${i.bought?"checked":""} onchange="toggleShop('${i.id}',this.checked)">
        <div class="grow"><span class="strike">${esc(i.name)}</span> <span class="small-text">${qtyLabel(i)}${i.manual?" · manual":""}</span></div>
        <button class="secondary small" onclick="delShop('${i.id}')">Borrar</button></div></div>`;
    });
  });
  h+=`<div class="card"><h3>Añadir artículo manual</h3>
    <label>Nombre</label><input id="sh-name" placeholder="Ej.: café">
    <div class="grid2"><div><label>Cantidad</label><input id="sh-qty" type="number" inputmode="decimal" min="0"></div>
    <div><label>Unidad</label><select id="sh-unit"><option>ud</option><option>g</option><option>ml</option></select></div></div>
    <label>Categoría</label><select id="sh-cat"><option>Fruta y verdura</option><option>Proteína y lácteos</option><option>Despensa</option><option>Condimentos y extras</option><option>Otros</option></select>
    <button style="margin-top:12px" onclick="addShop()">Añadir</button></div>`;
  return h;
}
function toggleShop(id,v){ const i=S.shopping.find(x=>x.id===id); if(i){i.bought=v;save();render();} }
function delShop(id){ S.shopping=S.shopping.filter(x=>x.id!==id); save(); render(); }
function clearBought(){ S.shopping=S.shopping.filter(x=>!x.bought); save(); render(); }
function addShop(){
  const name=$("#sh-name").value.trim(); if(!name){toast("Escribe un nombre");return;}
  S.shopping.push({id:uid(),key:"manual-"+uid(),name,qty:parseFloat($("#sh-qty").value)||0,unit:$("#sh-unit").value,cat:$("#sh-cat").value,bought:false,manual:true});
  save(); render();
}
async function shareShopping(){
  const text="Lista de la compra Björn Fit\n"+S.shopping.map(i=>`${i.bought?"✓":"-"} ${i.name}: ${qtyLabel(i)}`).join("\n");
  try{ if(navigator.share){ await navigator.share({title:"Lista de la compra",text}); return; } throw 0; }
  catch(e){ try{ await navigator.clipboard.writeText(text); toast("Lista copiada"); }catch(_){ openSheet(`<h2>Lista de la compra</h2><textarea rows="14" readonly>${esc(text)}</textarea><button class="secondary" onclick="closeSheet()">Cerrar</button>`); } }
}

function showExercise(id){
  const e=exerciseById(id); if(!e) return;
  openSheet(`<img class="hero exercise-click" src="${exerciseImage(e)}" alt="Imagen del ejercicio ${esc(e.name)}. Toca para verla a pantalla completa" onclick="openExerciseViewer('${e.id}')">
    <h2>${esc(e.name)}</h2><p class="sub">${esc(e.muscle)} · ${esc(e.equipment)} · modelo ${S.profile.model==="male"?"masculino":"femenino"}</p>
    <p>${esc(e.instructions)}</p><h3>Claves para principiantes</h3>
    <ul>${e.cues.map(c=>`<li>${esc(c)}</li>`).join("")}</ul>
    <p class="small-text">Orientativo; no sustituye instrucción profesional. Para si aparece dolor.</p>
    <button class="secondary" onclick="closeSheet()">Cerrar</button>`);
}
function viewEntreno(){
  if(S.activeSession) return viewSession();
  let h=`<h1>Entreno</h1><p class="sub">Plantilla editable de ${S.workoutDays.length} días y biblioteca de ejercicios.</p>
  <div class="seg"><button class="${trainingView==="dias"?"active":""}" onclick="trainingView='dias';render()">Mis días</button>
  <button class="${trainingView==="biblio"?"active":""}" onclick="trainingView='biblio';render()">Biblioteca</button></div><div style="height:12px"></div>`;
  if(trainingView==="biblio"){
    h+=EXERCISES.map(e=>`<div class="card"><div class="row"><img class="thumb exercise-click" src="${exerciseImage(e)}" alt="Foto de ${esc(e.name)}. Toca para verla a pantalla completa" loading="lazy" onclick="openExerciseViewer('${e.id}')">
      <div class="grow"><h3>${esc(e.name)}</h3><div class="small-text">${esc(e.muscle)} · ${esc(e.equipment)}</div></div>
      <button class="secondary small" onclick="showExercise('${e.id}')">Cómo se hace</button></div></div>`).join("");
    return h;
  }
  S.workoutDays.forEach(day=>{
    h+=`<div class="card"><div class="row"><input class="grow" value="${esc(day.name)}" onchange="renameDay('${day.id}',this.value)" aria-label="Nombre del día">
      <button onclick="startSession('${day.id}')">Empezar</button></div>`;
    day.exercises.forEach((x,i)=>{
      const e=exerciseById(x.exerciseId); if(!e) return;
      h+=`<div class="row" style="margin-top:12px"><img class="thumb exercise-click" src="${exerciseImage(e)}" alt="Foto de ${esc(e.name)}. Toca para verla a pantalla completa" loading="lazy" onclick="openExerciseViewer('${e.id}')">
        <div class="grow"><h3>${esc(e.name)}</h3><div class="small-text">${esc(e.muscle)} · ${esc(e.equipment)}</div>
        <div class="grid2" style="grid-template-columns:1fr 1fr 1fr;margin-top:6px">
          <label style="margin:0">Series<input type="number" min="1" max="10" value="${x.sets}" onchange="editEx('${day.id}',${i},'sets',this.value)"></label>
          <label style="margin:0">Reps<input type="number" min="1" max="200" value="${x.reps}" onchange="editEx('${day.id}',${i},'reps',this.value)"></label>
          <label style="margin:0">Descanso s<input type="number" min="0" max="600" step="15" value="${x.rest}" onchange="editEx('${day.id}',${i},'rest',this.value)"></label>
        </div></div>
        <button class="secondary small" onclick="removeEx('${day.id}',${i})">Quitar</button></div>`;
    });
    h+=`<div class="row" style="margin-top:12px"><select id="add-${day.id}" class="grow">${EXERCISES.map(e=>`<option value="${e.id}">${esc(e.name)}</option>`).join("")}</select>
      <button class="secondary small" onclick="addEx('${day.id}')">Añadir ejercicio</button></div>
      <button class="danger small" style="margin-top:12px" onclick="delDay('${day.id}')">Eliminar día</button></div>`;
  });
  h+=`<button class="secondary" onclick="addDay()">+ Añadir día</button>`;
  return h;
}
function renameDay(id,v){ const d=S.workoutDays.find(x=>x.id===id); if(d){d.name=v;save();} }
function editEx(dayId,i,field,v){ const d=S.workoutDays.find(x=>x.id===dayId); if(d){d.exercises[i][field]=Math.max(0,parseInt(v)||0);save();} }
function removeEx(dayId,i){ const d=S.workoutDays.find(x=>x.id===dayId); if(d){d.exercises.splice(i,1);save();render();} }
function addEx(dayId){ const d=S.workoutDays.find(x=>x.id===dayId); const sel=$("#add-"+dayId);
  if(d&&sel){d.exercises.push({exerciseId:sel.value,sets:3,reps:10,rest:90});save();render();} }
function delDay(id){ if(confirm("¿Eliminar este día de entrenamiento?")){S.workoutDays=S.workoutDays.filter(x=>x.id!==id);save();render();} }
function addDay(){ S.workoutDays.push({id:uid(),name:"Día "+(S.workoutDays.length+1),exercises:[]}); save(); render(); }
function startSession(dayId){
  const day=S.workoutDays.find(x=>x.id===dayId); if(!day||!day.exercises.length){toast("Añade ejercicios primero");return;}
  S.activeSession={id:uid(),date:todayStr(),dayName:day.name,
    entries:day.exercises.map(x=>({exerciseId:x.exerciseId,rest:x.rest,
      sets:Array.from({length:x.sets},()=>({kg:"",reps:x.reps,done:false}))}))};
  save(); tab="entreno"; render();
}
let timerInt=null,timerLeft=0;
function startTimer(sec){
  clearInterval(timerInt); timerLeft=sec; updateTimer();
  timerInt=setInterval(()=>{ timerLeft--; updateTimer();
    if(timerLeft<=0){ clearInterval(timerInt); if(navigator.vibrate) navigator.vibrate([200,100,200]); toast("¡Descanso terminado!"); } },1000);
}
function updateTimer(){ const el=$("#timer"); if(el) el.textContent=Math.floor(Math.max(0,timerLeft)/60)+":"+String(Math.max(0,timerLeft)%60).padStart(2,"0"); }
function viewSession(){
  const s=S.activeSession;
  let h=`<h1>${esc(s.dayName)}</h1><p class="sub">Registra kg y repeticiones; marca cada serie al terminarla.</p>
  <div class="card"><div class="timer" id="timer">0:00</div>
  <div class="row" style="justify-content:center"><button class="secondary small" onclick="startTimer(60)">1:00</button>
  <button class="secondary small" onclick="startTimer(90)">1:30</button><button class="secondary small" onclick="startTimer(120)">2:00</button></div></div>`;
  s.entries.forEach((en,ei)=>{
    const e=exerciseById(en.exerciseId);
    h+=`<div class="card"><div class="row"><img class="thumb exercise-click" src="${exerciseImage(e)}" alt="Foto de ${esc(e.name)}. Toca para verla a pantalla completa" onclick="openExerciseViewer('${e.id}')">
      <div class="grow"><h3>${esc(e.name)}</h3><div class="small-text">Descanso ${en.rest} s</div></div>
      <button class="secondary small" onclick="startTimer(${en.rest})">⏱ Descanso</button></div>
      <div class="setrow small-text"><span>Serie</span><span style="text-align:center">kg</span><span style="text-align:center">reps</span><span></span></div>`;
    en.sets.forEach((set,si)=>{
      h+=`<div class="setrow"><span>${si+1}</span>
        <input type="number" inputmode="decimal" min="0" step="0.5" value="${set.kg}" placeholder="kg" onchange="editSet(${ei},${si},'kg',this.value)">
        <input type="number" inputmode="numeric" min="0" value="${set.reps}" onchange="editSet(${ei},${si},'reps',this.value)">
        <input type="checkbox" class="check" ${set.done?"checked":""} onchange="editSet(${ei},${si},'done',this.checked)"></div>`;
    });
    h+=`<button class="secondary small" onclick="addSet(${ei})">+ Serie</button></div>`;
  });
  h+=`<button style="width:100%" onclick="finishSession()">Terminar y guardar sesión</button>
      <button class="danger" style="width:100%;margin-top:10px" onclick="cancelSession()">Descartar sesión</button>`;
  return h;
}
function editSet(ei,si,field,v){ const set=S.activeSession.entries[ei].sets[si];
  set[field]=field==="done"?v:(parseFloat(String(v).replace(",","."))||0); save(); }
function addSet(ei){ const en=S.activeSession.entries[ei]; const last=en.sets[en.sets.length-1]||{kg:"",reps:10};
  en.sets.push({kg:last.kg,reps:last.reps,done:false}); save(); render(); }
function finishSession(){
  const s=S.activeSession;
  s.entries.forEach(en=>en.sets=en.sets.filter(set=>set.done||set.kg>0));
  s.entries=s.entries.filter(en=>en.sets.length);
  if(s.entries.length){ S.sessions.unshift(s); toast("Sesión guardada 💪"); } else toast("Sesión sin series registradas");
  S.activeSession=null; clearInterval(timerInt); save(); tab="progreso"; render();
}
function cancelSession(){ if(confirm("¿Descartar la sesión en curso?")){S.activeSession=null;clearInterval(timerInt);save();render();} }
function sessionVolume(s){ return s.entries.reduce((a,en)=>a+en.sets.reduce((b,set)=>b+(set.kg||0)*(set.reps||0),0),0); }
function viewProgreso(){
  const best={};
  S.sessions.forEach(s=>s.entries.forEach(en=>en.sets.forEach(set=>{
    if(set.kg>0){ const rm=set.kg*(1+(set.reps||0)/30);
      if(!best[en.exerciseId]||rm>best[en.exerciseId].rm) best[en.exerciseId]={kg:set.kg,reps:set.reps,rm}; }
  })));
  const weights=[...S.weights].sort((a,b)=>a.date.localeCompare(b.date));
  const wMin=weights.length?Math.min(...weights.map(w=>w.kg)):0, wMax=weights.length?Math.max(...weights.map(w=>w.kg)):1;
  let h=`<h1>Progreso</h1><p class="sub">Historial, mejores cargas y peso corporal.</p>
  <div class="card"><h3>Peso corporal</h3>
    <div class="row"><input id="w-kg" type="number" inputmode="decimal" step="0.1" min="25" max="400" placeholder="kg de hoy" class="grow">
    <button onclick="addWeight()">Registrar</button></div>
    ${weights.slice(-14).map(w=>`<div class="bar-row"><span style="width:74px">${dayLabel(w.date)}</span>
      <div class="bar-track"><div class="bar-fill" style="width:${wMax>wMin?20+80*(w.kg-wMin)/(wMax-wMin):60}%"></div></div>
      <b>${fmt(w.kg,1)} kg</b></div>`).join("")||'<p class="small-text">Aún sin registros.</p>'}
  </div>
  <h2>Mejores cargas (1RM estimado)</h2>
  ${Object.keys(best).length?Object.entries(best).map(([id,b])=>{const e=exerciseById(id);return `<div class="card" style="padding:10px 14px"><div class="row">
    <div class="grow"><h3>${esc(e?e.name:id)}</h3><div class="small-text">${fmt(b.kg,1)} kg × ${b.reps} reps</div></div>
    <span class="chip">1RM ≈ <b>${fmt(b.rm,1)} kg</b></span></div></div>`;}).join(""):'<div class="card">Completa una sesión con kg para ver tus marcas.</div>'}
  <h2>Historial de sesiones</h2>`;
  h+=S.sessions.length?S.sessions.map(s=>`<div class="card"><div class="row"><div class="grow">
    <h3>${esc(s.dayName)}</h3><div class="small-text">${dayLabel(s.date)} · volumen ${fmt(sessionVolume(s))} kg</div>
    <div class="small-text">${s.entries.map(en=>{const e=exerciseById(en.exerciseId);return esc(e?e.name:en.exerciseId)+" ("+en.sets.length+" series)";}).join(" · ")}</div></div>
    <button class="secondary small" onclick="delSession('${s.id}')">Borrar</button></div></div>`).join("")
    :'<div class="card">Aún no hay sesiones guardadas.</div>';
  return h;
}
function addWeight(){ const kg=parseFloat(($("#w-kg").value||"").replace(",","."));
  if(!kg||kg<25||kg>400){toast("Introduce un peso válido");return;}
  S.weights=S.weights.filter(w=>w.date!==todayStr()); S.weights.push({date:todayStr(),kg});
  S.profile.weight=kg; save(); render(); toast("Peso registrado"); }
function delSession(id){ if(confirm("¿Borrar esta sesión del historial?")){S.sessions=S.sessions.filter(s=>s.id!==id);save();render();} }

function profileForm(){
  const p=S.profile;
  return `<label>Nombre (opcional)</label><input id="p-name" value="${esc(p.name)}" autocomplete="name">
  <label>Sexo para la fórmula Harris-Benedict</label>
  <select id="p-sex"><option value="female" ${p.sex==="female"?"selected":""}>Mujer</option><option value="male" ${p.sex==="male"?"selected":""}>Hombre</option></select>
  <div class="grid2">
    <div><label>Edad (años)</label><input id="p-age" type="number" inputmode="numeric" min="10" max="110" value="${p.age}"></div>
    <div><label>Altura (cm)</label><input id="p-height" type="number" inputmode="decimal" min="100" max="250" value="${p.height}"></div>
    <div><label>Peso (kg)</label><input id="p-weight" type="number" inputmode="decimal" step="0.1" min="25" max="400" value="${p.weight}"></div>
    <div><label>Comidas al día</label><select id="p-meals">${[3,4,5].map(n=>`<option ${p.meals===n?"selected":""}>${n}</option>`).join("")}</select></div>
  </div>
  <label>Nivel de actividad</label>
  <select id="p-activity">${ACTIVITIES.map(([l,f])=>`<option value="${f}" ${p.activity===f?"selected":""}>${l}</option>`).join("")}</select>
  <div class="grid2">
    <div><label>Ajuste calórico (%)</label><input id="p-adjust" type="number" inputmode="decimal" min="-40" max="40" value="${p.adjust}"></div>
    <div><label>Proteína (g/kg)</label><input id="p-protein" type="number" inputmode="decimal" step="0.1" min="0.5" max="4" value="${p.protein}"></div>
    <div><label>Grasa (g/kg)</label><input id="p-fat" type="number" inputmode="decimal" step="0.1" min="0" max="3" value="${p.fat}"></div>
    <div><label>Dieta</label><select id="p-diet">${DIETS.map(([v,l])=>`<option value="${v}" ${p.diet===v?"selected":""}>${l}</option>`).join("")}</select></div>
  </div>
  <label>Ingredientes a evitar (separados por comas)</label>
  <input id="p-avoid" value="${esc(p.avoid)}" placeholder="Ej.: nueces, atún">
  <label>Modelo de ejercicios</label>
  <div class="seg"><button type="button" class="${p.model==="female"?"active":""}" onclick="setModel('female')">Femenino</button>
  <button type="button" class="${p.model==="male"?"active":""}" onclick="setModel('male')">Masculino</button></div>
  <p class="small-text">De momento solo la sentadilla usa foto fotorrealista según el modelo; el resto se sustituirá en la v0.4.</p>`;
}
function readProfileForm(){
  const v=(id,fb)=>{const n=parseFloat(($("#"+id).value||"").replace(",","."));return isNaN(n)?fb:n;};
  Object.assign(S.profile,{name:$("#p-name").value.trim(),sex:$("#p-sex").value,
    age:v("p-age",S.profile.age),height:v("p-height",S.profile.height),weight:v("p-weight",S.profile.weight),
    meals:parseInt($("#p-meals").value)||4,activity:parseFloat($("#p-activity").value)||1.55,
    adjust:v("p-adjust",0),protein:v("p-protein",2),fat:v("p-fat",0.8),
    diet:$("#p-diet").value,avoid:$("#p-avoid").value});
}
function setModel(m){ if($("#p-name")) readProfileForm(); S.profile.model=m; save(); render(); }
function calcCard(){
  const n=nutrition();
  return `<div class="card"><h3>Tu objetivo estimado</h3>
    <div class="big">${fmt(n.target)} kcal<span class="small-text"> / día</span></div>
    <p class="small-text">BMR ${fmt(n.bmr)} kcal · TDEE ${fmt(n.tdee)} kcal (Harris-Benedict revisada)</p>
    ${macroChips({kcal:n.target,protein:n.protein,carbs:n.carbs,fat:n.fat})}
    ${n.warnings.map(w=>`<div class="warn">⚠️ ${esc(w)}</div>`).join("")}
    <p class="small-text">Estimación general, no consejo médico.</p></div>`;
}
function viewPerfil(){
  return `<h1>Perfil</h1><p class="sub">Datos locales en este iPhone. Sin cuentas ni nube.</p>
  <div class="card"><div class="row">${avatarHtml(88)}<div class="grow"><h3>Foto de perfil</h3>
    <p class="small-text">Se guarda solo en este dispositivo.</p>
    <div class="row" style="flex-wrap:wrap">
      <label class="secondary" style="margin:0;background:var(--card2);border:1px solid var(--border);border-radius:10px;padding:8px 12px;color:var(--text);font-weight:600;cursor:pointer">
        ${S.photo?"Cambiar foto":"Añadir foto"}<input type="file" accept="image/*" hidden onchange="onPhoto(this)"></label>
      <label class="secondary" style="margin:0;background:var(--card2);border:1px solid var(--border);border-radius:10px;padding:8px 12px;color:var(--text);font-weight:600;cursor:pointer">
        Hacer foto<input type="file" accept="image/*" capture="user" hidden onchange="onPhoto(this)"></label>
      ${S.photo?'<button class="danger small" onclick="delPhoto()">Eliminar</button>':""}
    </div></div></div></div>
  <div class="card">${profileForm()}
    <button style="width:100%;margin-top:16px" onclick="saveProfile()">Guardar y recalcular plan</button></div>
  ${calcCard()}
  <div class="card"><h3>Copia de seguridad</h3>
    <p class="small-text">Exporta un JSON con tu perfil, plan, registros y foto. Guárdalo fuera del iPhone: si borras la app o los datos de Safari, esta copia es tu respaldo.</p>
    <div class="row" style="flex-wrap:wrap"><button class="secondary small" onclick="exportJSON()">Exportar copia JSON</button>
    <label style="margin:0;background:var(--card2);border:1px solid var(--border);border-radius:10px;padding:8px 12px;color:var(--text);font-weight:600;cursor:pointer">
      Importar copia<input type="file" accept="application/json,.json" hidden onchange="importJSON(this)"></label></div></div>
  <div class="card"><h3>Acerca de Björn Fit</h3>
    <img class="promo" src="assets/promo_bjorn_fit.webp" alt="Foto promocional de Björn Fit" loading="lazy">
    <p class="small-text">Imagen promocional aportada por Ivan. Fotos de comidas y ejercicios generadas con IA a partir de fotos aportadas por Ivan; la técnica mostrada es orientativa y no sustituye instrucción profesional. Björn Fit PWA v0.5.0 · funciona sin conexión tras la primera carga.</p></div>
  <button class="danger" style="width:100%" onclick="wipeData()">Borrar todos mis datos</button>`;
}
function saveProfile(){
  readProfileForm(); generatePlan(); save(); render(); toast("Perfil guardado y plan recalculado");
}
function onPhoto(input){
  const file=input.files&&input.files[0]; if(!file) return;
  const img=new Image(), url=URL.createObjectURL(file);
  img.onload=()=>{
    const side=Math.min(img.naturalWidth,img.naturalHeight);
    const c=document.createElement("canvas"); c.width=c.height=512;
    c.getContext("2d").drawImage(img,(img.naturalWidth-side)/2,(img.naturalHeight-side)/2,side,side,0,0,512,512);
    S.photo=c.toDataURL("image/jpeg",0.85); URL.revokeObjectURL(url); save(); render(); toast("Foto guardada en este iPhone");
  };
  img.onerror=()=>toast("No se pudo leer esa imagen");
  img.src=url;
}
function delPhoto(){ S.photo=null; save(); render(); }
function exportJSON(){
  const blob=new Blob([JSON.stringify({app:"BjornFitPWA",version:1,exportedAt:new Date().toISOString(),state:S},null,1)],{type:"application/json"});
  const a=document.createElement("a"); a.href=URL.createObjectURL(blob);
  a.download="bjornfit-copia-"+todayStr()+".json"; a.click(); setTimeout(()=>URL.revokeObjectURL(a.href),4000);
}
function importJSON(input){
  const file=input.files&&input.files[0]; if(!file) return;
  file.text().then(t=>{
    try{ const data=JSON.parse(t), st=data.state||data;
      if(!st.profile) throw 0;
      S=Object.assign(defaultState(),st); S.profile=Object.assign(defaultState().profile,st.profile);
      S.onboarded=true; save(); render(); toast("Copia restaurada");
    }catch(e){ toast("Ese archivo no es una copia válida de Björn Fit"); }
  });
}
function wipeData(){
  if(confirm("¿Borrar perfil, plan, registros, sesiones y foto de este iPhone? No se puede deshacer.")){
    localStorage.removeItem(LS_KEY); S=defaultState(); tab="hoy"; render();
  }
}
function viewOnboarding(){
  return `<img class="promo" src="assets/promo_bjorn_fit.webp" alt="Björn Fit">
  <h1 style="margin-top:16px">Bienvenido a Björn Fit</h1>
  <p class="sub">Nutrición con macros, entrenamiento guiado y progreso. Sin cuentas: tus datos viven solo en este iPhone.</p>
  <div class="card">${profileForm()}
    <button style="width:100%;margin-top:16px" onclick="finishOnboarding()">Crear mi plan</button></div>
  <p class="small-text">Consejo: en Safari, Compartir → «Añadir a pantalla de inicio» para usarla como una app.</p>`;
}
function finishOnboarding(){
  readProfileForm(); S.onboarded=true; generatePlan(); regenerateShopping(); save(); render();
  toast("Plan creado. ¡A entrenar! 💪");
}
const TABS=[["hoy","🏠","Hoy"],["nutricion","🥗","Nutrición"],["entreno","🏋️","Entreno"],["progreso","📈","Progreso"],["perfil","👤","Perfil"]];
function render(){
  ensurePlan();
  const views={hoy:viewHoy,nutricion:viewNutricion,entreno:viewEntreno,progreso:viewProgreso,perfil:viewPerfil};
  $("#app").innerHTML = S.onboarded
    ? `<main>${views[tab]()}</main><nav id="tabs">${TABS.map(([id,ic,l])=>
        `<button class="${tab===id?"active":""}" onclick="tab='${id}';render();window.scrollTo(0,0)"><span class="ic">${ic}</span>${l}</button>`).join("")}</nav>`
    : `<main>${viewOnboarding()}</main>`;
  window.scrollTo(0,window.scrollY);
}
/* v0.5: visor de ejercicios a pantalla completa (pinza, arrastre, doble toque) */
let viewerState=null;
function openExerciseViewer(id){
  const e=exerciseById(id); if(!e) return;
  const v=$("#viewer");
  v.innerHTML=`<img class="viewer-img" src="${exerciseImage(e)}" alt="Foto a pantalla completa del ejercicio ${esc(e.name)}" draggable="false">
    <div class="viewer-name">${esc(e.name)}</div>
    <button class="viewer-close" aria-label="Cerrar foto a pantalla completa" onclick="closeExerciseViewer()">✕</button>
    <div class="viewer-hint">Pinza o doble toque para ampliar · toca para cerrar</div>`;
  v.hidden=false;
  viewerState={scale:1,x:0,y:0,pointers:new Map(),pinchDist:0,lastTap:0,moved:false};
  const img=v.querySelector(".viewer-img");
  const apply=()=>{ img.style.transform=`translate(${viewerState.x}px,${viewerState.y}px) scale(${viewerState.scale})`;
    const hint=v.querySelector(".viewer-hint"); if(hint) hint.style.display=viewerState.scale>1.01?"none":""; };
  const clamp=()=>{ const mx=(viewerState.scale-1)*innerWidth/2, my=(viewerState.scale-1)*innerHeight/2;
    viewerState.x=Math.max(-mx,Math.min(mx,viewerState.x));
    viewerState.y=Math.max(-my,Math.min(my,viewerState.y)); };
  img.addEventListener("pointerdown",ev=>{ img.setPointerCapture(ev.pointerId);
    viewerState.pointers.set(ev.pointerId,{x:ev.clientX,y:ev.clientY}); viewerState.moved=false;
    if(viewerState.pointers.size===2){ const pts=[...viewerState.pointers.values()];
      viewerState.pinchDist=Math.hypot(pts[0].x-pts[1].x,pts[0].y-pts[1].y); } });
  img.addEventListener("pointermove",ev=>{ if(!viewerState.pointers.has(ev.pointerId)) return;
    const prev=viewerState.pointers.get(ev.pointerId);
    viewerState.pointers.set(ev.pointerId,{x:ev.clientX,y:ev.clientY});
    if(viewerState.pointers.size===2){ const pts=[...viewerState.pointers.values()];
      const d=Math.hypot(pts[0].x-pts[1].x,pts[0].y-pts[1].y);
      if(viewerState.pinchDist>0) viewerState.scale=Math.max(1,Math.min(4,viewerState.scale*d/viewerState.pinchDist));
      viewerState.pinchDist=d; viewerState.moved=true;
      if(viewerState.scale<=1.01){ viewerState.x=0; viewerState.y=0; } clamp(); apply();
    } else if(viewerState.scale>1.01){
      viewerState.x+=ev.clientX-prev.x; viewerState.y+=ev.clientY-prev.y;
      if(Math.abs(ev.clientX-prev.x)+Math.abs(ev.clientY-prev.y)>2) viewerState.moved=true;
      clamp(); apply(); } });
  const endPointer=ev=>{ const wasTap=viewerState.pointers.size===1&&!viewerState.moved;
    viewerState.pointers.delete(ev.pointerId);
    if(viewerState.pointers.size<2) viewerState.pinchDist=0;
    if(wasTap&&ev.type==="pointerup"){ const now=Date.now();
      if(now-viewerState.lastTap<320){ viewerState.lastTap=0;
        if(viewerState.scale>1.01){ viewerState.scale=1; viewerState.x=0; viewerState.y=0; }
        else viewerState.scale=2.5;
        apply();
      } else { viewerState.lastTap=now;
        setTimeout(()=>{ if(viewerState&&viewerState.lastTap===now&&viewerState.scale<=1.01) closeExerciseViewer(); },330); } } };
  img.addEventListener("pointerup",endPointer);
  img.addEventListener("pointercancel",endPointer);
}
function closeExerciseViewer(){ const v=$("#viewer"); v.hidden=true; v.innerHTML=""; viewerState=null; }
document.addEventListener("keydown",ev=>{ if(ev.key==="Escape"&&!$("#viewer").hidden) closeExerciseViewer(); });

/* v0.5: splash promocional ~2 s al cargar, con fundido; tocar lo salta */
(function(){
  const splash=$("#splash"); if(!splash) return;
  let done=false;
  const hide=()=>{ if(done) return; done=true; splash.classList.add("hide");
    setTimeout(()=>splash.remove(),500); };
  splash.addEventListener("click",hide);
  setTimeout(hide,2000);
})();

render();
if("serviceWorker" in navigator){
  window.addEventListener("load",()=>navigator.serviceWorker.register("sw.js").catch(()=>{}));
}
