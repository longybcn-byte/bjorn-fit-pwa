"use strict";
/* Björn Fit PWA v0.6.4 — datos locales en este dispositivo, sin cuentas ni servidor.
   v0.6.4: 8 recetas predefinidas nuevas (salmón/atún/pulpo con tag
   «pescado», hamburguesa brioche, pasta boloñesa y tostada de aguacate)
   y foto empaquetada para la tortita y el batido de Ivan si no tienen
   foto propia. v0.6.3: «Balance calórico del día» en Hoy, histórico persistente por día
   (S.history), programación semanal de recetas (días concretos o N días/semana),
   fibra opcional y dos recetas de Ivan sembradas una sola vez.
   v0.6.2: ingredientes por filas, detalle de carrera (desnivel, parciales,
   FC), «Calorías gastadas» con deduplicación app/Salud/Strava e importación
   Strava por archivo GPX/TCX. v0.6.1: selector de recetas y sección
   «Recetas» con recetas propias/adaptadas en localStorage (S.customRecipes). */
const {recipes: RECIPES, exercises: EXERCISES} = window.BF_DATA;
/* Busca también en las recetas propias/adaptadas (S se inicializa justo debajo;
   esta función solo se llama con S ya creado). */
const recipeById = id => RECIPES.find(r => r.id === id) || (S.customRecipes||[]).find(r => r.id === id);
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

/* RECIPE-PURE-START: lógica pura de recetas (sin DOM), probada en Node extrayendo este bloque.
   Una receta propia/adaptada tiene la misma forma que una predefinida
   (id, name, meal, tags, minutes, kcal, protein, carbs, fat, ingredients,
   instructions, image) más: meals[] (comidas del día a las que sirve),
   custom:true, adaptedFrom (id de origen o null), fiber (g por ración o
   null si no se sabe), schedule (programación semanal o null), note y
   macrosEstimated. La programación de una predefinida (no editable) vive
   aparte en S.recipeSchedules[id]; la de una propia, en recipe.schedule. */
const RECIPE_MEALS=["Desayuno","Comida","Cena","Snack"];
const WEEKDAY_SHORT=["L","M","X","J","V","S","D"]; /* 1=lunes ... 7=domingo */
const WEEKDAY_LONG=["lunes","martes","miércoles","jueves","viernes","sábado","domingo"];
function weekdayMon1Of(dateStr){ /* 1=lunes ... 7=domingo, sin depender de zona horaria */
  const p=String(dateStr||"").split("-").map(Number);
  if(p.length!==3||p.some(isNaN)) return null;
  const dow=new Date(Date.UTC(p[0],p[1]-1,p[2])).getUTCDay(); /* 0=domingo */
  return dow===0?7:dow;
}
/* Programación semanal: null (sin programar, automática como siempre) |
   {mode:"weekdays",weekdays:[1..7]} días concretos |
   {mode:"daysPerWeek",count:1..7} N días por semana repartidos. */
function normalizeRecipeSchedule(raw){
  if(!raw||typeof raw!=="object") return null;
  if(raw.mode==="weekdays"){
    const days=[...new Set((Array.isArray(raw.weekdays)?raw.weekdays:[])
      .map(Number).filter(d=>Number.isInteger(d)&&d>=1&&d<=7))].sort((a,b)=>a-b);
    return days.length?{mode:"weekdays",weekdays:days}:null;
  }
  if(raw.mode==="daysPerWeek"){
    const count=Math.round(Number(raw.count));
    return count>=1&&count<=7?{mode:"daysPerWeek",count}:null;
  }
  return null;
}
function scheduleLabel(schedule){
  const s=normalizeRecipeSchedule(schedule);
  if(!s) return "Sin programar (automática)";
  if(s.mode==="daysPerWeek")
    return s.count===7?"Todos los días":s.count+(s.count===1?" día":" días")+" por semana";
  if(s.weekdays.length===7) return "Todos los días";
  return s.weekdays.map(d=>WEEKDAY_SHORT[d-1]).join(", ");
}
function scheduleHash(str){ /* determinista, para repartir/desempatar sin azar */
  let h=0; const s=String(str||"");
  for(let i=0;i<s.length;i++) h=(Math.imul(h,31)+s.charCodeAt(i))>>>0;
  return h;
}
/* Colocación de recetas programadas en una semana de plan.
   recipes: recetas con su schedule efectivo ya puesto en r.schedule.
   dates: 7 fechas YYYY-MM-DD del plan; slots: comidas del día del perfil.
   Reglas deterministas:
   - Prioridad: días concretos antes que N días/semana; dentro de cada modo,
     orden alfabético por nombre y luego id. La primera que llega a un hueco
     (fecha+comida) se lo queda; las demás no cupo ese día y generan aviso.
   - Una receta se coloca una vez al día, en la primera de sus comidas que
     exista en los slots del perfil (si no existe, p. ej. snack con 3
     comidas, aviso de «sin hueco»).
   - N días/semana: se elige el subconjunto de días (búsqueda exhaustiva,
     máx. 35 combinaciones) que más días libres ocupa, con menos días
     seguidos (sin seguidos si es posible), mayor separación mínima y
     desempate por hash del id (recetas distintas tienden a repartirse).
   Devuelve {byDateSlot:{"fecha|Comida":recipeId}, warnings:[...]}. */
function planScheduledPlacements(recipes,dates,slots){
  const byDateSlot={}, warnings=[];
  const scheduled=(recipes||[])
    .map(r=>({recipe:r,schedule:normalizeRecipeSchedule(r&&r.schedule)}))
    .filter(x=>x.schedule)
    .sort((a,b)=>{
      const pa=a.schedule.mode==="weekdays"?0:1, pb=b.schedule.mode==="weekdays"?0:1;
      return pa-pb||String(a.recipe.name).localeCompare(String(b.recipe.name),"es")||
        String(a.recipe.id).localeCompare(String(b.recipe.id));
    });
  const slotFor=r=>recipeMealsOf(r).find(m=>(slots||[]).includes(m))||null;
  const warn=(r,date,slot,reason,message)=>
    warnings.push({recipeId:r.id,recipeName:r.name,date:date||null,slot:slot||null,reason,message});
  scheduled.forEach(({recipe:r,schedule})=>{
    const slot=slotFor(r);
    if(!slot){
      warn(r,null,recipeMealsOf(r)[0],"sin-hueco",
        `«${r.name}» está programada (${scheduleLabel(schedule).toLowerCase()}) pero tu perfil no tiene hueco de ${recipeMealsOf(r)[0].toLowerCase()} en el plan: no se ha colocado.`);
      return;
    }
    if(schedule.mode==="weekdays"){
      dates.forEach(date=>{
        if(!schedule.weekdays.includes(weekdayMon1Of(date))) return;
        const key=date+"|"+slot;
        if(byDateSlot[key]){
          const winner=(recipes||[]).find(x=>x.id===byDateSlot[key]);
          warn(r,date,slot,"choque",
            `«${r.name}» no cupo el ${WEEKDAY_LONG[weekdayMon1Of(date)-1]} ${date} en ${slot.toLowerCase()}: ese hueco ya lo ocupa «${winner?winner.name:byDateSlot[key]}» (prioridad de días concretos y orden alfabético). Cámbiala a mano si la prefieres.`);
        } else byDateSlot[key]=r.id;
      });
      return;
    }
    /* N días/semana: mejor subconjunto de índices 0..6 */
    const count=Math.min(schedule.count,dates.length);
    const offset=scheduleHash(r.id)%7;
    const free=dates.map(date=>!byDateSlot[date+"|"+slot]);
    let best=null;
    const consider=idxs=>{
      const placed=idxs.filter(i=>free[i]).length;
      let adj=0;
      for(let k=1;k<idxs.length;k++) if(idxs[k]===idxs[k-1]+1) adj++;
      let minGap=7;
      if(idxs.length>1){
        const gaps=[];
        for(let k=1;k<idxs.length;k++) gaps.push(idxs[k]-idxs[k-1]);
        gaps.push(7-(idxs[idxs.length-1]-idxs[0]));
        minGap=Math.min(...gaps);
      }
      const tie=idxs.reduce((a,i)=>a+((i-offset+7)%7),0);
      const cand={idxs:[...idxs],placed,adj,minGap,tie};
      if(!best||cand.placed>best.placed||
         (cand.placed===best.placed&&(cand.adj<best.adj||
          (cand.adj===best.adj&&(cand.minGap>best.minGap||
           (cand.minGap===best.minGap&&cand.tie<best.tie)))))) best=cand;
    };
    const walk=(start,chosen)=>{
      if(chosen.length===count){ consider(chosen); return; }
      for(let i=start;i<dates.length;i++){ chosen.push(i); walk(i+1,chosen); chosen.pop(); }
    };
    walk(0,[]);
    let placedCount=0;
    (best?best.idxs:[]).forEach(i=>{
      const key=dates[i]+"|"+slot;
      if(byDateSlot[key]) return;
      byDateSlot[key]=r.id; placedCount++;
    });
    if(placedCount<count)
      warn(r,null,slot,"choque",
        `«${r.name}» está programada ${count} día(s) por semana en ${slot.toLowerCase()} pero solo cupo ${placedCount}: el resto de huecos ya los ocupan otras recetas programadas.`);
  });
  return {byDateSlot,warnings};
}
function recipeMealsOf(r){
  const list=Array.isArray(r&&r.meals)?r.meals.filter(m=>RECIPE_MEALS.includes(m)):[];
  if(list.length) return [...new Set(list)];
  return RECIPE_MEALS.includes(r&&r.meal)?[r.meal]:["Comida"];
}
function recipeFitsMeal(r,meal){ return recipeMealsOf(r).includes(meal); }
function recipeSearchText(r){
  return ((r.name||"")+" "+(r.ingredients||[]).join(" ")+" "+recipeMealsOf(r).join(" "))
    .toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g,"");
}
function filterRecipes(recipes,meal,query){
  const q=String(query||"").trim().toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g,"");
  return (recipes||[]).filter(r=>(!meal||meal==="Todas"||recipeFitsMeal(r,meal))&&(!q||recipeSearchText(r).includes(q)));
}
function kcalFromMacros(protein,carbs,fat){
  return Math.round((Number(protein)||0)*4+(Number(carbs)||0)*4+(Number(fat)||0)*9);
}
const RECIPE_IMAGE_MAX_CHARS=900000; /* ~675 KB binarios: techo prudente para localStorage */
function normalizeCustomRecipe(raw,makeId){
  if(!raw||typeof raw!=="object") return null;
  const name=String(raw.name||"").trim();
  if(!name) return null;
  let id=String(raw.id||"");
  if(!/^[A-Za-z0-9_-]+$/.test(id)) id="custom-"+(makeId?makeId():Math.random().toString(36).slice(2,10));
  const meals=recipeMealsOf(raw);
  const num=v=>{ const n=parseFloat(String(v??"").replace(",",".")); return isNaN(n)||n<0?0:n; };
  let ingredients=[];
  if(Array.isArray(raw.ingredients)) ingredients=raw.ingredients.map(x=>String(x).trim()).filter(Boolean);
  else if(typeof raw.ingredients==="string") ingredients=raw.ingredients.split(/\r?\n/).map(x=>x.trim()).filter(Boolean);
  let image=typeof raw.image==="string"?raw.image:"";
  const imageOk=/^data:image\/(jpeg|png|webp);base64,/.test(image)||/^assets\/[A-Za-z0-9_\/.-]+$/.test(image);
  if(!imageOk||image.length>RECIPE_IMAGE_MAX_CHARS) image="";
  return {id,name,meal:meals[0],meals,
    tags:Array.isArray(raw.tags)?raw.tags.filter(t=>typeof t==="string") : [],
    minutes:Math.round(num(raw.minutes)),kcal:num(raw.kcal),protein:num(raw.protein),
    carbs:num(raw.carbs),fat:num(raw.fat),
    fiber:(raw.fiber===null||raw.fiber===undefined||raw.fiber==="")?null:num(raw.fiber),
    schedule:normalizeRecipeSchedule(raw.schedule),
    note:String(raw.note||"").trim().slice(0,300),
    macrosEstimated:raw.macrosEstimated===true,
    ingredients,
    instructions:String(raw.instructions||"").trim(),image,
    custom:true,adaptedFrom:typeof raw.adaptedFrom==="string"&&raw.adaptedFrom?raw.adaptedFrom:null,
    createdAt:typeof raw.createdAt==="string"?raw.createdAt:null,
    updatedAt:typeof raw.updatedAt==="string"?raw.updatedAt:null};
}
function normalizeCustomRecipes(list,predefinedIds,makeId){
  const seen=new Set(predefinedIds||[]), out=[];
  (Array.isArray(list)?list:[]).forEach(raw=>{
    const r=normalizeCustomRecipe(raw,makeId);
    if(!r) return;
    if(seen.has(r.id)) r.id="custom-"+(makeId?makeId():Math.random().toString(36).slice(2,10));
    seen.add(r.id); out.push(r);
  });
  return out;
}
function cloneRecipeForAdapt(source,newId,nowIso){
  const meals=recipeMealsOf(source);
  return {id:newId,name:String(source.name||"Receta")+" (adaptada)",meal:meals[0],meals:[...meals],
    tags:[...(source.tags||[])],minutes:source.minutes||0,kcal:source.kcal||0,
    protein:source.protein||0,carbs:source.carbs||0,fat:source.fat||0,
    fiber:(source.fiber===null||source.fiber===undefined)?null:source.fiber,
    schedule:normalizeRecipeSchedule(source.schedule),
    note:source.note||"",macrosEstimated:source.macrosEstimated===true,
    ingredients:[...(source.ingredients||[])],instructions:source.instructions||"",
    image:source.image||"",custom:true,adaptedFrom:source.id,
    createdAt:nowIso||null,updatedAt:nowIso||null};
}
function validateRecipeDraft(d){
  const errors=[];
  if(!String(d.name||"").trim()) errors.push("Ponle un nombre a la receta.");
  if(!recipeMealsOf(d).length||!(d.meals||[]).filter(m=>RECIPE_MEALS.includes(m)).length)
    errors.push("Elige al menos una comida del día (desayuno, comida, cena o snack).");
  if(!(d.ingredients||[]).filter(x=>String(x).trim()).length)
    errors.push("Añade al menos un ingrediente.");
  if(!(Number(d.kcal)>0)&&!(Number(d.protein)>0)&&!(Number(d.carbs)>0)&&!(Number(d.fat)>0))
    errors.push("Indica las kcal o los macros por ración.");
  if(d.schedule&&d.schedule.mode==="weekdays"&&
     !(d.schedule.weekdays||[]).filter(x=>x>=1&&x<=7).length)
    errors.push("Elige al menos un día de la semana para la programación, o déjala sin programar.");
  if(d.schedule&&d.schedule.mode==="daysPerWeek"&&
     !(Number(d.schedule.count)>=1&&Number(d.schedule.count)<=7))
    errors.push("Los días por semana deben estar entre 1 y 7.");
  return errors;
}
/* Sustituye en el plan las comidas que usaban una receta borrada.
   replacementFor(slot) devuelve la receta sustituta (o null). Devuelve nº de cambios. */
function replaceRecipeInPlan(days,deletedId,replacementFor,onReplace){
  let changed=0;
  (days||[]).forEach(day=>(day.meals||[]).forEach(m=>{
    if(m.recipeId!==deletedId) return;
    const rep=replacementFor(m.slot);
    if(rep){ m.recipeId=rep.id; m.consumed=false; if(onReplace) onReplace(m,rep); changed++; }
  }));
  return changed;
}
/* v0.6.2: ingredientes como filas editables {qty,name}. Se serializan a las
   mismas líneas «cantidad nombre» de siempre (ingredients sigue siendo un
   array de líneas: lista de la compra y recetas antiguas intactas).
   Parseo seguro: cantidad = prefijo numérico (entero, decimal o fracción,
   también mixta «1 1/2») con unidad opcional de una lista cerrada; si no
   encaja, cantidad vacía y nombre = línea entera. */
const INGREDIENT_UNITS=["g","kg","mg","ml","cl","l","ud","uds","unidad","unidades",
  "cucharada","cucharadas","cucharadita","cucharaditas","taza","tazas","vaso","vasos",
  "diente","dientes","loncha","lonchas","rebanada","rebanadas","pieza","piezas",
  "lata","latas","bote","botes","sobre","sobres","puñado","puñados","rama","ramas",
  "hoja","hojas","filete","filetes"];
function parseIngredientLine(line){
  const s=String(line||"").trim();
  if(!s) return {qty:"",name:""};
  const m=s.match(/^(\d+\s+\d+\/\d+|\d+\/\d+|\d+(?:[.,]\d+)?)\s*([A-Za-zÁÉÍÓÚÜÑáéíóúüñ]+)?\s+(.+)$/);
  if(m){
    const unit=(m[2]||"").toLowerCase();
    if(m[2]&&INGREDIENT_UNITS.includes(unit))
      return {qty:(m[1].replace(/\s+/g," ")+" "+unit),name:m[3].trim()};
    if(!m[2]) return {qty:m[1].replace(/\s+/g," "),name:m[3].trim()};
    /* número + palabra que no es unidad: «2 huevos» -> cantidad «2» */
    return {qty:m[1].replace(/\s+/g," "),name:(m[2]+" "+m[3]).trim()};
  }
  const attached=s.match(/^(\d+(?:[.,]\d+)?)(g|kg|mg|ml|cl|l)\s+(.+)$/i);
  if(attached) return {qty:attached[1]+" "+attached[2].toLowerCase(),name:attached[3].trim()};
  return {qty:"",name:s};
}
function ingredientRowsFromLines(lines){
  const rows=(Array.isArray(lines)?lines:[]).map(parseIngredientLine).filter(r=>r.name||r.qty);
  return rows.length?rows:[{qty:"",name:""}];
}
function serializeIngredientRows(rows){
  return (Array.isArray(rows)?rows:[])
    .map(r=>({qty:String(r&&r.qty||"").trim().replace(/\s+/g," "),
               name:String(r&&r.name||"").trim().replace(/\s+/g," ")}))
    .filter(r=>r.name)
    .map(r=>r.qty?r.qty+" "+r.name:r.name);
}
function moveIngredientRow(rows,idx,dir){
  const out=(Array.isArray(rows)?rows:[]).slice();
  const j=idx+dir;
  if(idx<0||idx>=out.length||j<0||j>=out.length) return out;
  const tmp=out[idx]; out[idx]=out[j]; out[j]=tmp;
  return out;
}
/* Compatibilidad con la dieta del perfil (paridad con Android): las
   propias/adaptadas siempre encajan; una pescetariana admite también
   vegetariana/vegana y una vegetariana admite vegana. */
function recipeDietOk(recipe,diet){
  if(!recipe||recipe.custom||!diet||diet==="omnivora") return true;
  const tags=recipe.tags||[];
  if(diet==="vegana") return tags.includes("vegana");
  if(diet==="vegetariana") return tags.includes("vegetariana")||tags.includes("vegana");
  if(diet==="pescetariana") return tags.includes("pescetariana")||
    tags.includes("vegetariana")||tags.includes("vegana");
  return tags.includes(diet); /* sin_gluten, sin_lactosa */
}
/* Ingredientes a evitar: busca en nombre, ingredientes y tags, así
   «pescado» marca/excluye salmón, atún y pulpo (v0.6.4) aunque la
   palabra no salga en la receta. avoid = lista ya en minúsculas. */
function recipeHasAvoid(recipe,avoid){
  const hay=((recipe.name||"")+" "+(recipe.ingredients||[]).join(" ")+" "+
    (recipe.tags||[]).join(" ").replace(/_/g," ")).toLowerCase();
  return (avoid||[]).some(a=>a&&hay.includes(a));
}
/* v0.6.3: recetas de Ivan sembradas una sola vez (IDs estables). La tortita
   lleva los macros que dio Ivan; el batido, una estimación editable con nota.
   Ambas programadas todos los días (desayuno y snack/merienda). */
const SEEDED_IVAN_RECIPES=[
  {id:"ivan-tortita-avena",
   name:"Tortita de avena con crema de cacahuete y arándanos",
   meal:"Desayuno",meals:["Desayuno"],tags:[],minutes:0,
   kcal:145,protein:14,carbs:13,fat:4,fiber:2,
   schedule:{mode:"weekdays",weekdays:[1,2,3,4,5,6,7]},
   note:"",macrosEstimated:false,
   ingredients:["100 g tortita de avena","crema de cacahuete","arándanos"],
   instructions:"Unta la crema de cacahuete sobre la tortita de avena y añade los arándanos por encima.",
   image:"assets/meals/meal_tortita_avena.webp",custom:true,adaptedFrom:null,createdAt:null,updatedAt:null},
  {id:"ivan-batido-proteina",
   name:"Batido de proteína",
   meal:"Snack",meals:["Snack"],tags:[],minutes:0,
   kcal:167,protein:26,carbs:4,fat:6,fiber:null,
   schedule:{mode:"weekdays",weekdays:[1,2,3,4,5,6,7]},
   note:"Macros estimadas y editables: ajústalas a tu proteína en polvo y tu leche de almendra habituales.",
   macrosEstimated:true,
   ingredients:["30 g proteína en polvo","400 g leche de almendra"],
   instructions:"Mezcla la proteína en polvo con la leche de almendra hasta que se disuelva bien.",
   image:"assets/meals/meal_batido_proteina.webp",custom:true,adaptedFrom:null,createdAt:null,updatedAt:null},
];
/* Siembra idempotente: si el flag ya está puesto no toca nada (ni resucita
   recetas borradas); si no, añade solo las que falten por id sin pisar una
   existente con ese id (edición previa) y pone el flag. Pura: no muta la
   lista de entrada. */
function applySeededIvanRecipes(customRecipes,alreadySeeded){
  const list=Array.isArray(customRecipes)?customRecipes.slice():[];
  if(alreadySeeded) return {recipes:list,seeded:true,added:[]};
  const added=[];
  SEEDED_IVAN_RECIPES.forEach(seed=>{
    if(list.some(r=>r&&r.id===seed.id)) return;
    const copy=JSON.parse(JSON.stringify(seed));
    list.push(copy); added.push(copy);
  });
  return {recipes:list,seeded:true,added};
}
/* v0.6.4: foto empaquetada para la tortita y el batido de Ivan ya
   sembrados sin imagen. Se asigna una sola vez (flag
   seededIvanImagesV064) y solo si la receta existe y no tiene foto:
   una foto propia (data:) o cualquier otra imagen se respeta, las
   ediciones no se tocan (solo cambia image) y una receta borrada no
   resucita. Si después quita la foto, el flag evita reasignarla.
   Pura: no muta la lista ni las recetas de entrada. */
const SEEDED_IVAN_RECIPE_IMAGES={
  "ivan-tortita-avena":"assets/meals/meal_tortita_avena.webp",
  "ivan-batido-proteina":"assets/meals/meal_batido_proteina.webp",
};
function applySeededIvanRecipeImages(customRecipes,alreadyAssigned){
  const list=Array.isArray(customRecipes)?customRecipes.slice():[];
  if(alreadyAssigned) return {recipes:list,assigned:true,changed:[]};
  const changed=[];
  const recipes=list.map(r=>{
    const image=r&&SEEDED_IVAN_RECIPE_IMAGES[r.id];
    if(!image||r.image) return r;
    changed.push(r.id);
    return {...r,image};
  });
  return {recipes,assigned:true,changed};
}
/* RECIPE-PURE-END */
/* BALANCE-PURE-START: balance calórico e histórico por día (sin DOM).
   Balance hasta ahora = consumidas registradas − gastadas hasta ahora
   (lógica v0.6.2). Proyección a día completo: se supone que hoy se come
   hasta el objetivo (o lo ya consumido si ya se superó, sin comer más) y
   que el gasto del día completo es la estimación de «Calorías gastadas»:
     proyectado = max(consumidas, objetivo) − gasto estimado día completo.
   Negativo = déficit, positivo = superávit. Todo son estimaciones. */
function computeCalorieBalance(input){
  const num=v=>{ const n=Number(v); return isFinite(n)?n:0; };
  const consumedKcal=num(input&&input.consumedKcal);
  const targetKcal=num(input&&input.targetKcal);
  const burnedSoFarKcal=num(input&&input.burnedSoFarKcal);
  const burnedFullDayKcal=num(input&&input.burnedFullDayKcal);
  const balanceSoFarKcal=consumedKcal-burnedSoFarKcal;
  const projectedConsumedKcal=Math.max(consumedKcal,targetKcal);
  const projectedBalanceKcal=projectedConsumedKcal-burnedFullDayKcal;
  const kind=v=>v<-0.5?"deficit":v>0.5?"superavit":"equilibrio";
  return {consumedKcal,targetKcal,burnedSoFarKcal,burnedFullDayKcal,
    balanceSoFarKcal,balanceKind:kind(balanceSoFarKcal),
    remainingToTargetKcal:targetKcal-consumedKcal,
    overTargetKcal:Math.max(0,consumedKcal-targetKcal),
    projectedConsumedKcal,projectedBalanceKcal,
    projectedKind:kind(projectedBalanceKcal)};
}
/* Snapshot pequeño por día (sin fotos ni recorridos): cabe de sobra en
   localStorage (~200 bytes/día). El día actual se actualiza al usar la app;
   al pasar de día se cierra una vez con el basal completo y queda
   congelado (finalized:true), no se recalcula aunque luego se importen
   datos de ese día. */
function historyAddDays(dateStr,n){
  const p=String(dateStr||"").split("-").map(Number);
  const d=new Date(Date.UTC(p[0],(p[1]||1)-1,p[2]||1));
  d.setUTCDate(d.getUTCDate()+n);
  return d.getUTCFullYear()+"-"+String(d.getUTCMonth()+1).padStart(2,"0")+"-"+
    String(d.getUTCDate()).padStart(2,"0");
}
function buildHistorySnapshot(input){
  const r=v=>Math.round(Number(v)||0);
  const burned=input.burned||{};
  const consumedKcal=r(input.consumedKcal);
  const burnedKcal=r(burned.total);
  const weightKg=(input.weightKg===null||input.weightKg===undefined||
    !(Number(input.weightKg)>0))?null:Math.round(Number(input.weightKg)*10)/10;
  return {date:input.date,targetKcal:r(input.targetKcal),consumedKcal,
    burnedKcal,
    breakdown:{basal:r(burned.basalSoFar),strength:r(burned.strengthKcal),
      running:r(burned.runningKcal),other:r(burned.otherKcal)},
    balanceKcal:consumedKcal-burnedKcal,weightKg,
    finalized:input.finalized===true,
    updatedAt:input.updatedAt||null};
}
function normalizeHistorySnapshot(raw,dateKey){
  if(!raw||typeof raw!=="object") return null;
  const date=/^\d{4}-\d{2}-\d{2}$/.test(String(raw.date||""))?raw.date:dateKey;
  if(!/^\d{4}-\d{2}-\d{2}$/.test(String(date||""))) return null;
  const b=(raw.breakdown&&typeof raw.breakdown==="object")?raw.breakdown:{};
  return buildHistorySnapshot({date,targetKcal:raw.targetKcal,
    consumedKcal:raw.consumedKcal,
    burned:{total:raw.burnedKcal,basalSoFar:b.basal,strengthKcal:b.strength,
      runningKcal:b.running,otherKcal:b.other},
    weightKg:raw.weightKg,finalized:raw.finalized===true,
    updatedAt:typeof raw.updatedAt==="string"?raw.updatedAt:null});
}
function normalizeHistory(raw){
  const out={};
  if(!raw||typeof raw!=="object"||Array.isArray(raw)) return out;
  Object.keys(raw).sort().forEach(key=>{
    const snap=normalizeHistorySnapshot(raw[key],key);
    if(snap) out[snap.date]=snap;
  });
  return out;
}
/* Lista de los últimos N días (del más antiguo al más reciente) con
   snapshot o null («sin datos»). */
function historyRange(history,endDate,dayCount){
  const out=[];
  for(let i=dayCount-1;i>=0;i--){
    const date=historyAddDays(endDate,-i);
    out.push({date,snapshot:(history&&history[date])||null});
  }
  return out;
}
/* Totales y medias de los últimos N días, solo sobre días con registro. */
function historyAverages(history,endDate,dayCount){
  const days=historyRange(history,endDate,dayCount).filter(d=>d.snapshot);
  const sum=k=>days.reduce((a,d)=>a+(Number(d.snapshot[k])||0),0);
  const n=days.length;
  const avg=k=>n?sum(k)/n:null;
  return {dayCount,daysWithData:n,
    totalConsumedKcal:sum("consumedKcal"),totalBurnedKcal:sum("burnedKcal"),
    totalBalanceKcal:sum("balanceKcal"),
    avgTargetKcal:avg("targetKcal"),avgConsumedKcal:avg("consumedKcal"),
    avgBurnedKcal:avg("burnedKcal"),avgBalanceKcal:avg("balanceKcal")};
}
/* BALANCE-PURE-END */
function allRecipes(){ return RECIPES.concat(S.customRecipes||[]); }
function scheduleOf(recipe){
  if(!recipe) return null;
  if(recipe.custom) return normalizeRecipeSchedule(recipe.schedule);
  return normalizeRecipeSchedule((S.recipeSchedules||{})[recipe.id]);
}
function normalizeRecipeSchedulesState(){
  const out={};
  if(S.recipeSchedules&&typeof S.recipeSchedules==="object"&&!Array.isArray(S.recipeSchedules))
    Object.keys(S.recipeSchedules).forEach(id=>{
      const s=normalizeRecipeSchedule(S.recipeSchedules[id]);
      if(s&&/^[A-Za-z0-9_-]+$/.test(id)) out[id]=s;
    });
  S.recipeSchedules=out;
}
function normalizeHistoryState(){ S.history=normalizeHistory(S.history); }
function normalizeRecipesState(){
  S.customRecipes=normalizeCustomRecipes(S.customRecipes,RECIPES.map(r=>r.id),uid);
}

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
    photo:null,plan:null,foodLog:[],shopping:[],customRecipes:[],recipeSchedules:{},seededIvanRecipesV063:false,seededIvanImagesV064:false,history:{},workoutDays:defaultWorkoutDays(),sessions:[],weights:[],activeSession:null,runPlans:[],runs:[],health:{days:{},workouts:[],lastSync:null,source:""}};
}
let S;
try{ S = Object.assign(defaultState(), JSON.parse(localStorage.getItem(LS_KEY)||"null")||{}); }
catch(e){ S = defaultState(); }
S.profile = Object.assign(defaultState().profile, S.profile||{});
normalizeRecipesState();
normalizeRunningState();
normalizeHealthState();
normalizeRecipeSchedulesState();
normalizeHistoryState();
/* La siembra v0.6.3 se hace al final del archivo, antes del primer render:
   necesita constantes del plan (SLOT_W) ya inicializadas. */
function save(){ try{ localStorage.setItem(LS_KEY, JSON.stringify(S)); return true; }
  catch(e){ toast("No se pudo guardar: almacenamiento lleno. Exporta una copia."); return false; } }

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
  /* Para generar el plan automáticamente: predefinidas + propias/adaptadas que
     sirven para esa comida. Las propias no se filtran por dieta (las creó la
     propia persona para sí misma), pero sí por ingredientes a evitar. */
  const avoid=S.profile.avoid.toLowerCase().split(",").map(x=>x.trim()).filter(Boolean);
  let list=allRecipes().filter(r=>recipeFitsMeal(r,meal));
  const diet=S.profile.diet;
  if(diet!=="omnivora"){ const f=list.filter(r=>recipeDietOk(r,diet)); if(f.length) list=f; }
  const f2=list.filter(r=>!recipeHasAvoid(r,avoid));
  return f2.length?f2:list;
}
function slotsFor(meals){
  if(meals<=3) return ["Desayuno","Comida","Cena"];
  if(meals===4) return ["Desayuno","Comida","Snack","Cena"];
  return ["Desayuno","Snack","Comida","Snack","Cena"];
}
const SLOT_W={Desayuno:.25,Comida:.35,Cena:.30,Snack:.10};
function servingFor(recipe,slot){
  if(!recipe||!(recipe.kcal>0)) return 1;
  const slots=slotsFor(S.profile.meals), total=slots.reduce((a,s)=>a+SLOT_W[s],0);
  const slotKcal=nutrition().target*SLOT_W[slot]/total;
  return Math.round(Math.min(1.8,Math.max(.5,slotKcal/recipe.kcal))*20)/20;
}
/* Pool automático de un hueco: como antes, pero las recetas programadas no
   salen por azar fuera de sus días (solo donde las coloca la programación),
   salvo que no quede ninguna otra elegible para ese hueco. */
function autoRecipesForSlot(slot){
  const list=eligibleRecipes(slot);
  const unprogrammed=list.filter(r=>!scheduleOf(r));
  return unprogrammed.length?unprogrammed:list;
}
function generatePlan(){
  const start=todayStr(), slots=slotsFor(S.profile.meals), days=[];
  const dates=[]; for(let d=0;d<7;d++) dates.push(addDays(start,d));
  /* Programadas: se colocan primero en su comida y día; el resto de huecos
     se rellena con la rotación automática de siempre. Los choques quedan
     en S.plan.warnings para avisar en Nutrición. */
  const withSchedule=allRecipes()
    .map(r=>({...r,schedule:scheduleOf(r)}))
    .filter(r=>r.schedule);
  const {byDateSlot,warnings}=planScheduledPlacements(withSchedule,dates,slots);
  for(let d=0;d<7;d++){
    const used={};
    days.push({date:dates[d],meals:slots.map((slot,i)=>{
      const scheduledId=byDateSlot[dates[d]+"|"+slot];
      if(scheduledId){
        const r=recipeById(scheduledId);
        if(r){ used[r.id]=1;
          return {slot,recipeId:r.id,serving:servingFor(r,slot),consumed:false}; }
      }
      const list=autoRecipesForSlot(slot);
      let idx=(d*2+i)%list.length, r=list[idx];
      if(used[r.id]&&list.length>1){ idx=(idx+1)%list.length; r=list[idx]; }
      used[r.id]=1;
      return {slot,recipeId:r.id,serving:servingFor(r,slot),consumed:false};
    })});
  }
  S.plan={weekStart:start,days,warnings};
}
function ensurePlan(){
  if(!S.plan||!S.plan.days||todayStr()>S.plan.days[6].date) generatePlan();
}
function planDay(date){ ensurePlan(); return S.plan.days.find(d=>d.date===date)||null; }
/* Siembra v0.6.3 (una vez, con flag): añade las recetas de Ivan si faltan y,
   si ya había un plan en curso, las mete en sus huecos de hoy (si no están
   marcadas consumidas) y de los días siguientes sin regenerar todo el plan.
   Si el perfil no tiene hueco de snack, avisa en S.plan.warnings. */
function ensureSeededIvanRecipes(){
  const res=applySeededIvanRecipes(S.customRecipes,S.seededIvanRecipesV063===true);
  S.customRecipes=res.recipes;
  const flagChanged=S.seededIvanRecipesV063!==true;
  S.seededIvanRecipesV063=true;
  /* v0.6.4: foto para tortita/batido ya sembrados sin imagen (una vez,
     sin pisar foto propia ni resucitar borradas). */
  const imgRes=applySeededIvanRecipeImages(S.customRecipes,S.seededIvanImagesV064===true);
  S.customRecipes=imgRes.recipes;
  const imgFlagChanged=S.seededIvanImagesV064!==true;
  S.seededIvanImagesV064=true;
  if(res.added.length&&S.plan&&Array.isArray(S.plan.days)){
    const slots=slotsFor(S.profile.meals), today=todayStr();
    if(!Array.isArray(S.plan.warnings)) S.plan.warnings=[];
    res.added.forEach(recipe=>{
      const slot=recipeMealsOf(recipe).find(m=>slots.includes(m));
      if(!slot){
        const msg=`«${recipe.name}» está programada todos los días pero tu perfil no tiene hueco de ${recipeMealsOf(recipe)[0].toLowerCase()} en el plan: no se ha colocado.`;
        if(!S.plan.warnings.some(w=>w.recipeId===recipe.id&&w.reason==="sin-hueco"))
          S.plan.warnings.push({recipeId:recipe.id,recipeName:recipe.name,date:null,
            slot:recipeMealsOf(recipe)[0],reason:"sin-hueco",message:msg});
        return;
      }
      S.plan.days.forEach(day=>{
        if(day.date<today) return;
        const meal=day.meals.find(m=>m.slot===slot);
        if(!meal) return;
        if(day.date===today&&meal.consumed) return; /* no reescribir lo ya comido */
        meal.recipeId=recipe.id; meal.serving=servingFor(recipe,slot);
        meal.consumed=false;
      });
    });
  }
  if(res.added.length||flagChanged||imgRes.changed.length||imgFlagChanged) save();
  return res;
}
function mealMacros(m){ const r=recipeById(m.recipeId); if(!r) return {kcal:0,protein:0,carbs:0,fat:0,fiber:0};
  return {kcal:r.kcal*m.serving,protein:r.protein*m.serving,carbs:r.carbs*m.serving,
    fat:r.fat*m.serving,fiber:(r.fiber||0)*m.serving}; }
/* Consumido registrado en una fecha: comidas del plan marcadas consumidas
   (si ese día sigue en el plan actual) + comida manual de ese día. */
function consumedOnDate(date){
  let a={kcal:0,protein:0,carbs:0,fat:0,fiber:0};
  const day=(S.plan&&Array.isArray(S.plan.days))?
    S.plan.days.find(d=>d.date===date):null;
  if(day) day.meals.filter(m=>m.consumed).forEach(m=>{
    const x=mealMacros(m); for(const k in a) a[k]+=x[k]; });
  (S.foodLog||[]).filter(f=>f.date===date).forEach(f=>{
    a.kcal+=f.kcal||0; a.protein+=f.protein||0; a.carbs+=f.carbs||0;
    a.fat+=f.fat||0; a.fiber+=f.fiber||0; });
  return a;
}
function consumedToday(){ ensurePlan(); return consumedOnDate(todayStr()); }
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
  if(/pollo|pavo|ternera|huevo|salmón|merluza|atún|pulpo|edamame|tofu|tempeh|yogur|queso|leche|claras|fiambre/.test(n)) return "Proteína y lácteos";
  if(/arroz|pasta|avena|pan|brioche|quinoa|cuscús|fideos|granola|pita|patata|boniato|lentejas|garbanzos/.test(n)) return "Despensa";
  if(/aceite|miel|tahini|nueces|cacahuete|proteína|curry|cúrcuma|pimentón|soja|sésamo|semillas|hierbas|limón|lima/.test(n)) return "Condimentos y extras";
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
let recipeFilterMeal="Todas", recipeSearchQuery="";
function toast(msg){ const t=$("#toast"); t.textContent=msg; t.hidden=false; clearTimeout(t._h); t._h=setTimeout(()=>t.hidden=true,2600); }
function avatarHtml(size){ return S.photo?`<img class="avatar" style="width:${size}px;height:${size}px" src="${S.photo}" alt="Foto de perfil">`
  :`<div class="avatar avatar-ph" style="width:${size}px;height:${size}px" aria-hidden="true">👤</div>`; }
function macroChips(m){ return `<div class="macro"><span class="chip"><b>${fmt(m.kcal)}</b> kcal</span><span class="chip">Proteína <b>${fmt(m.protein)} g</b></span><span class="chip">Hidratos <b>${fmt(m.carbs)} g</b></span><span class="chip">Grasa <b>${fmt(m.fat)} g</b></span>${m.fiber?`<span class="chip">Fibra <b>${fmt(m.fiber)} g</b></span>`:""}</div>`; }
function recipeImgHtml(r,cls){
  /* v0.6.4: las imágenes nuevas van incrustadas (data URI) porque el
     conector de GitHub no publica binarios; se resuelve por ruta. */
  const src=r.image&&window.BJORN_MEAL_IMAGES_V064&&window.BJORN_MEAL_IMAGES_V064[r.image]||r.image;
  return r.image?`<img class="${cls}" src="${esc(src)}" alt="Foto del plato: ${esc(r.name)}" loading="lazy">`
    :`<div class="${cls} recipe-ph" aria-hidden="true">🍽️</div>`;
}
function recipeBadge(r){
  return r.custom?`<span class="badge">${r.adaptedFrom?"Adaptada":"Propia"}</span>`:`<span class="badge badge-soft">Predefinida</span>`;
}
function mealCard(m,date,idx,showCheck){
  const r=recipeById(m.recipeId); if(!r) return "";
  return `<div class="card ${m.consumed?"done":""}">
    ${recipeImgHtml(r,"meal-img")}
    <div class="row" style="margin-top:10px">
      ${showCheck?`<input type="checkbox" class="check" ${m.consumed?"checked":""} onchange="toggleMeal('${date}',${idx},this.checked)" aria-label="Marcar consumida">`:""}
      <div class="grow"><h3 class="strike">${esc(m.slot)} · ${esc(r.name)} ${r.custom?recipeBadge(r):""}</h3>
      <div class="small-text">${r.minutes?r.minutes+" min · ":""}ración ×${fmt(m.serving,2)}</div>${macroChips(mealMacros(m))}</div>
    </div>
    <div class="row" style="margin-top:10px">
      <button class="secondary small" onclick="showRecipe('${r.id}',${m.serving})">Ver receta</button>
      <button class="secondary small" onclick="swapMeal('${date}',${idx})">Cambiar</button>
    </div></div>`;
}
function showRecipe(id,serving=1,backDate=null,backIdx=null){
  const r=recipeById(id); if(!r) return;
  const origin=r.custom?(r.adaptedFrom?"Receta adaptada por ti":"Receta propia"):"Receta predefinida";
  const schedule=scheduleOf(r);
  openSheet(`${recipeImgHtml(r,"hero")}
    <h2>${esc(r.name)} ${recipeBadge(r)}</h2>
    <p class="sub">${esc(recipeMealsOf(r).join(" · "))}${r.minutes?" · "+r.minutes+" min":""} · ${origin}${(r.tags||[]).length?" · "+esc(r.tags.join(" · ").replace(/_/g," ")):""}</p>
    <p class="small-text" style="margin:0">Por ración${serving!==1?` (en tu plan: ración ×${fmt(serving,2)})`:""}:</p>
    ${macroChips({kcal:r.kcal,protein:r.protein,carbs:r.carbs,fat:r.fat,fiber:r.fiber||0})}
    ${r.note?`<p class="small-text">ℹ️ ${esc(r.note)}</p>`:""}
    ${serving!==1?`<p class="small-text">Con tu ración del plan: ${fmt(r.kcal*serving)} kcal · P ${fmt(r.protein*serving)} g · H ${fmt(r.carbs*serving)} g · G ${fmt(r.fat*serving)} g${r.fiber?` · Fibra ${fmt(r.fiber*serving)} g`:""}</p>`:""}
    <p class="small-text">📅 Programación semanal: <b>${esc(scheduleLabel(schedule))}</b>${schedule?" — se coloca sola en el plan al generarlo/regenerarlo; puedes cambiarla a mano cualquier día.":" — entra en el plan automáticamente como hasta ahora."}</p>
    <h3 style="margin-top:16px">Ingredientes${serving!==1?" (cantidad para tu ración)":""}</h3>
    ${r.ingredients.length?`<ul>${r.ingredients.map(i=>`<li>${esc(scaleIngredient(i,serving))}</li>`).join("")}</ul>`:`<p class="small-text">Sin ingredientes indicados.</p>`}
    <h3>Preparación</h3><p>${r.instructions?esc(r.instructions):'<span class="small-text">Sin preparación indicada.</span>'}</p>
    <div class="row" style="flex-wrap:wrap;margin-top:14px">
      ${r.custom?`<button class="small" onclick="openRecipeEditor('${r.id}')">Editar</button>
      <button class="danger small" onclick="deleteCustomRecipe('${r.id}')">Borrar</button>`
      :`<button class="small" onclick="adaptRecipe('${r.id}')">Adaptar a mi manera</button>`}
      <button class="secondary small" onclick="openScheduleEditor('${r.id}')">📅 Programar</button>
      <button class="secondary small" onclick="${backDate?`openRecipePicker('${backDate}',${backIdx})`:"closeSheet()"}">${backDate?"← Volver al selector":"Cerrar"}</button>
    </div>
    ${r.custom?"":'<p class="small-text">«Adaptar» crea una copia tuya editable; la predefinida queda intacta y no se puede borrar.</p>'}`);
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
/* Si ya había lista de la compra generada, se regenera para que refleje el
   plan actual (conserva lo marcado como comprado y los artículos manuales). */
function refreshShoppingIfExists(){
  if(S.shopping.some(i=>!i.manual)) regenerateShopping();
}
function applyRecipeToMeal(date,idx,recipe){
  const d=planDay(date); if(!d||!recipe) return false;
  const m=d.meals[idx];
  m.recipeId=recipe.id; m.serving=servingFor(recipe,m.slot); m.consumed=false;
  save(); refreshShoppingIfExists();
  return true;
}
function dayKcalTotal(date){
  const d=planDay(date); return d?d.meals.reduce((a,m)=>a+mealMacros(m).kcal,0):0;
}
/* v0.6.1: «Cambiar» abre un selector con TODAS las recetas adecuadas para esa
   comida (predefinidas y propias/adaptadas), con buscador y opción aleatoria. */
function swapMeal(date,idx){ openRecipePicker(date,idx); }
function openRecipePicker(date,idx){
  const d=planDay(date); if(!d) return; const m=d.meals[idx];
  const current=recipeById(m.recipeId);
  openSheet(`<h2>Cambiar ${esc(m.slot.toLowerCase())}</h2>
    <p class="sub">${esc(dayLabel(date))} · ahora: <b>${esc(current?current.name:"—")}</b>. Elige una receta para esta comida; la ración y las kcal/macros del día se recalculan solos.</p>
    <input id="picker-search" type="search" placeholder="Buscar por nombre o ingrediente…" autocomplete="off"
      oninput="renderRecipePickerList('${date}',${idx},this.value)">
    <div class="row" style="margin:12px 0;flex-wrap:wrap">
      <button class="secondary small" onclick="randomRecipeForMeal('${date}',${idx})">🎲 Aleatoria</button>
      <button class="secondary small" onclick="closeSheet()">Cancelar</button>
    </div>
    <div id="picker-list">${recipePickerListHtml(date,idx,"")}</div>`);
}
function recipePickerListHtml(date,idx,query){
  const d=planDay(date); if(!d) return ""; const m=d.meals[idx];
  const avoid=S.profile.avoid.toLowerCase().split(",").map(x=>x.trim()).filter(Boolean);
  const list=filterRecipes(allRecipes(),m.slot,query)
    .sort((a,b)=>(b.custom?1:0)-(a.custom?1:0)||a.name.localeCompare(b.name,"es"));
  if(!list.length) return `<div class="card">Ninguna receta de ${esc(m.slot.toLowerCase())} coincide con «${esc(query)}». Crea una en la pestaña Recetas.</div>`;
  return list.map(r=>{
    const serving=servingFor(r,m.slot), isCurrent=r.id===m.recipeId;
    const dietOk=recipeDietOk(r,S.profile.diet);
    const hasAvoid=recipeHasAvoid(r,avoid);
    return `<div class="card picker-item ${isCurrent?"picker-current":""}">
      <div class="row">${recipeImgHtml(r,"thumb")}
        <div class="grow"><h3>${esc(r.name)} ${recipeBadge(r)}${isCurrent?' <span class="badge badge-ok">Actual</span>':""}</h3>
        <div class="small-text">${r.minutes?r.minutes+" min · ":""}por ración: ${fmt(r.kcal)} kcal · P ${fmt(r.protein)} g · H ${fmt(r.carbs)} g · G ${fmt(r.fat)} g${r.fiber?` · Fibra ${fmt(r.fiber)} g`:""}${scheduleOf(r)?` · 📅 ${esc(scheduleLabel(scheduleOf(r)))}`:""}</div>
        <div class="small-text">En tu plan: ración ×${fmt(serving,2)} ≈ <b>${fmt(r.kcal*serving)} kcal</b>${!dietOk?" · ⚠️ fuera de tu dieta":""}${hasAvoid?" · ⚠️ lleva un ingrediente a evitar":""}</div></div>
      </div>
      <div class="row" style="margin-top:10px;flex-wrap:wrap">
        <button class="small" ${isCurrent?"disabled style=\"opacity:.5\"":""} onclick="chooseRecipeForMeal('${date}',${idx},'${r.id}')">${isCurrent?"Ya está en el plan":"Elegir esta"}</button>
        <button class="secondary small" onclick="showRecipe('${r.id}',${serving},'${date}',${idx})">Ver ficha</button>
      </div></div>`;
  }).join("");
}
function renderRecipePickerList(date,idx,query){
  const el=$("#picker-list"); if(el) el.innerHTML=recipePickerListHtml(date,idx,query);
}
function chooseRecipeForMeal(date,idx,recipeId){
  const r=recipeById(recipeId); if(!r) return;
  if(applyRecipeToMeal(date,idx,r)){
    closeSheet(); render();
    toast(`«${r.name}» en el plan · día: ${fmt(dayKcalTotal(date))} kcal`);
  }
}
function randomRecipeForMeal(date,idx){
  const d=planDay(date); if(!d) return; const m=d.meals[idx];
  const list=eligibleRecipes(m.slot).filter(r=>r.id!==m.recipeId);
  if(!list.length){ toast("No hay otra receta elegible para esta comida"); return; }
  chooseRecipeForMeal(date,idx,list[Math.floor(Math.random()*list.length)].id);
}
function coachTip(){
  const n=nutrition(), c=consumedToday(), left=n.target-c.kcal, t=todayStr();
  const trained=S.sessions.some(s=>s.date===t);
  if(left<0) return "Hoy ya superas el objetivo calórico estimado. Sin drama: cena ligera, paseo y mañana seguimos.";
  if(c.protein<n.protein*0.5) return `Vas bajo de proteína: te faltan unos ${fmt(n.protein-c.protein)} g. Prioriza la próxima comida rica en proteína.`;
  if(!trained) return "Aún no hay entreno registrado hoy. Si toca, empieza con el primer ejercicio: el resto sale solo.";
  return "Buen ritmo hoy. Mantén el plan, hidrátate y prepara la comida de mañana.";
}
/* v0.6.2: «Calorías gastadas» de hoy (derivado: se recalcula al registrar
   o importar; fórmula documentada en el bloque ENERGY-PURE). */
function burnedOnDate(date,minutesElapsed){
  normalizeHealthState();
  return computeBurnedCalories({
    bmr:nutrition().bmr,weightKg:S.profile.weight,date,
    minutesElapsed,
    runs:S.runs,sessions:S.sessions,
    healthWorkouts:S.health.workouts,
    healthDay:S.health.days[date]||null});
}
function burnedToday(){
  const now=new Date();
  return burnedOnDate(todayStr(),
    now.getHours()*60+now.getMinutes()+now.getSeconds()/60);
}
function burnedCardHtml(){
  const b=burnedToday();
  const row=(label,val)=>`<div class="row" style="justify-content:space-between;margin:4px 0">
    <span>${label}</span><b>${fmt(val)} kcal</b></div>`;
  return `<div class="card"><h3>🔥 Calorías gastadas</h3>
    <div class="row"><div class="grow"><div class="small-text">Total hasta ahora</div>
    <div class="big">${fmt(b.total)} <span class="small-text">kcal</span></div></div>
    <div style="text-align:right"><div class="small-text">Estimación a día completo</div>
    <div class="big" style="color:var(--accent2)">${fmt(b.fullDayEstimate)}</div>
    <div class="small-text">kcal</div></div></div>
    ${row("Basal hasta ahora (BMR prorrateado)",b.basalSoFar)}
    ${row("Fuerza",b.strengthKcal)}
    ${row("Running",b.runningKcal)}
    ${row("Otra actividad / pasos",b.otherKcal)}
    ${b.hasActivityData?"":'<p class="small-text">Sin datos de actividad de hoy todavía: importa Salud o registra una sesión y se recalcula solo.</p>'}
    <p class="small-text">Son estimaciones; las sesiones registradas en la app y en Salud a la vez se cuentan una sola vez.</p>
  </div>`;
}
/* v0.6.3: «Balance calórico del día» e histórico persistente por día. */
function signedKcal(v){
  const n=Math.round(Number(v)||0);
  return (n>0?"+":n<0?"−":"")+fmt(Math.abs(n));
}
function balanceKindLabel(kind){
  return kind==="deficit"?"déficit":kind==="superavit"?"superávit":"equilibrio";
}
function balanceToday(){
  const burned=burnedToday();
  return {burned,balance:computeCalorieBalance({
    consumedKcal:consumedToday().kcal,targetKcal:nutrition().target,
    burnedSoFarKcal:burned.total,burnedFullDayKcal:burned.fullDayEstimate})};
}
function balanceCardHtml(){
  const {balance:b}=balanceToday();
  const cls=b.balanceKind==="deficit"?"balance-deficit":
    b.balanceKind==="superavit"?"balance-superavit":"";
  const pcls=b.projectedKind==="deficit"?"balance-deficit":
    b.projectedKind==="superavit"?"balance-superavit":"";
  const row=(label,val)=>`<div class="row" style="justify-content:space-between;margin:4px 0">
    <span>${label}</span><b>${val}</b></div>`;
  return `<div class="card"><h3>⚖️ Balance calórico del día</h3>
    <div class="row"><div class="grow"><div class="small-text">Balance hasta ahora (${balanceKindLabel(b.balanceKind)})</div>
    <div class="big ${cls}">${signedKcal(b.balanceSoFarKcal)} <span class="small-text">kcal</span></div></div>
    <div style="text-align:right"><div class="small-text">Proyección a día completo</div>
    <div class="big ${pcls}">${signedKcal(b.projectedBalanceKcal)}</div>
    <div class="small-text">kcal · ${balanceKindLabel(b.projectedKind)}</div></div></div>
    ${row("Consumidas registradas",fmt(b.consumedKcal)+" kcal")}
    ${row("Gastadas hasta ahora",fmt(b.burnedSoFarKcal)+" kcal")}
    ${row("Objetivo del día",fmt(b.targetKcal)+" kcal")}
    ${b.remainingToTargetKcal>=0
      ?row("Te quedan hasta el objetivo",fmt(b.remainingToTargetKcal)+" kcal")
      :row("Ya superas el objetivo en",fmt(b.overTargetKcal)+" kcal")}
    <p class="small-text">Proyección: si hoy comes hasta tu objetivo (${fmt(b.projectedConsumedKcal)} kcal${b.overTargetKcal>0?", ya superado, sin contar más comidas":""}) y el gasto estimado del día completo es ${fmt(b.burnedFullDayKcal)} kcal, el balance sería ${signedKcal(b.projectedBalanceKcal)} kcal (${balanceKindLabel(b.projectedKind)}). Son estimaciones: marca las comidas consumidas y registra sesiones para que se acerque a la realidad.</p>
    <button class="secondary small" onclick="openHistory()">📅 Ver histórico por días</button>
  </div>`;
}
function weightOnDate(date){
  const entry=(S.weights||[]).filter(w=>w.date===date).pop();
  if(entry&&entry.kg>0) return entry.kg;
  normalizeHealthState();
  const day=S.health.days[date];
  return day&&day.weightKg>0?day.weightKg:null;
}
/* Genera/actualiza el snapshot de hoy y cierra (congela) los días pasados
   que aún no estuvieran cerrados. Se llama en cada render con la sesión
   iniciada, así cualquier cambio relevante (marcar comida, comida manual,
   sesión, running, importar Salud/Strava, peso, perfil) se refleja al
   volver a pintar. Solo guarda si algo cambió de verdad. */
function refreshHistorySnapshot(now=new Date()){
  if(!S.onboarded) return false;
  normalizeHistoryState();
  const today=todayStr(now);
  let changed=false;
  Object.keys(S.history).forEach(date=>{
    const snap=S.history[date];
    if(date>=today||snap.finalized) return;
    /* cierre del día: basal completo; consumidas del plan si ese día sigue
       en él, si no las del snapshot; objetivo y peso, los de ese día */
    const inPlan=S.plan&&Array.isArray(S.plan.days)&&
      S.plan.days.some(d=>d.date===date);
    S.history[date]=buildHistorySnapshot({date,targetKcal:snap.targetKcal,
      consumedKcal:inPlan?consumedOnDate(date).kcal:snap.consumedKcal,
      burned:burnedOnDate(date,1440),
      weightKg:weightOnDate(date)??snap.weightKg,
      finalized:true,updatedAt:now.toISOString()});
    changed=true;
  });
  const fresh=buildHistorySnapshot({date:today,targetKcal:nutrition().target,
    consumedKcal:consumedToday().kcal,burned:burnedToday(),
    weightKg:weightOnDate(today),finalized:false,
    updatedAt:now.toISOString()});
  const prev=S.history[today];
  const core=s=>JSON.stringify({...s,updatedAt:null});
  if(!prev||core(prev)!==core(fresh)){ S.history[today]=fresh; changed=true; }
  if(changed) save();
  return changed;
}
let historySelectedDate=null;
function historySnapshotHtml(snap){
  if(!snap) return `<p class="small-text">Sin datos para este día: no hay registro guardado.</p>`;
  const cls=snap.balanceKcal<0?"balance-deficit":snap.balanceKcal>0?"balance-superavit":"";
  const row=(label,val)=>`<div class="row" style="justify-content:space-between;margin:4px 0">
    <span>${label}</span><b>${val}</b></div>`;
  return `${row("Objetivo",fmt(snap.targetKcal)+" kcal")}
    ${row("Consumidas",fmt(snap.consumedKcal)+" kcal")}
    ${row("Gastadas"+(snap.finalized?"":" (hasta ahora)"),fmt(snap.burnedKcal)+" kcal")}
    <p class="small-text" style="margin:2px 0 6px">Desglose gasto: basal ${fmt(snap.breakdown.basal)} · fuerza ${fmt(snap.breakdown.strength)} · running ${fmt(snap.breakdown.running)} · otra actividad/pasos ${fmt(snap.breakdown.other)} kcal</p>
    <div class="row" style="justify-content:space-between;margin:4px 0">
      <span>Balance (${snap.balanceKcal<0?"déficit":snap.balanceKcal>0?"superávit":"equilibrio"})</span>
      <b class="${cls}">${signedKcal(snap.balanceKcal)} kcal</b></div>
    ${snap.weightKg?row("Peso",fmt(snap.weightKg,1)+" kg"):""}`;
}
function historyAveragesHtml(days){
  const a=historyAverages(S.history,todayStr(),days);
  if(!a.daysWithData)
    return `<div class="card"><h3>Últimos ${days} días</h3><p class="small-text">Sin datos todavía.</p></div>`;
  const row=(label,val)=>`<div class="row" style="justify-content:space-between;margin:4px 0">
    <span>${label}</span><b>${val}</b></div>`;
  return `<div class="card"><h3>Últimos ${days} días <span class="small-text">(${a.daysWithData} con datos)</span></h3>
    ${row("Media consumidas/día",fmt(a.avgConsumedKcal)+" kcal")}
    ${row("Media gastadas/día",fmt(a.avgBurnedKcal)+" kcal")}
    ${row("Media objetivo/día",fmt(a.avgTargetKcal)+" kcal")}
    ${row("Balance medio/día",signedKcal(a.avgBalanceKcal)+" kcal")}
    ${row("Totales (consumidas / gastadas / balance)",
      fmt(a.totalConsumedKcal)+" / "+fmt(a.totalBurnedKcal)+" / "+signedKcal(a.totalBalanceKcal)+" kcal")}
  </div>`;
}
function historySheetHtml(){
  normalizeHistoryState();
  const today=todayStr();
  const selected=historySelectedDate||today;
  const list=historyRange(S.history,today,30).slice().reverse();
  return `<h2>📅 Histórico calórico</h2>
    <p class="sub">Un registro pequeño por día, guardado solo en este móvil y incluido en la copia JSON. Hoy se actualiza al usar la app; los días pasados quedan cerrados. Sin registro = sin datos.</p>
    <label>Día a consultar</label>
    <input type="date" value="${selected}" max="${today}"
      onchange="historySelectedDate=this.value;openHistory()">
    <div class="card" style="margin-top:12px"><h3 style="text-transform:capitalize">${dayLabel(selected)}${selected===today?" · hoy":""}</h3>
    ${historySnapshotHtml(S.history[selected]||null)}</div>
    ${historyAveragesHtml(7)}
    ${historyAveragesHtml(30)}
    <h3 style="margin-top:16px">Últimos 30 días</h3>
    ${list.map(({date,snapshot:snap})=>`<div class="row history-row">
      <span class="grow" style="text-transform:capitalize">${dayLabel(date)}${date===today?" · hoy":""}</span>
      ${snap?`<span class="small-text">${fmt(snap.consumedKcal)} − ${fmt(snap.burnedKcal)} =</span>
        <b class="${snap.balanceKcal<0?"balance-deficit":snap.balanceKcal>0?"balance-superavit":""}">${signedKcal(snap.balanceKcal)} kcal</b>`
        :'<span class="small-text">sin datos</span>'}
    </div>`).join("")}
    <button class="secondary" style="margin-top:14px" onclick="closeSheet()">Cerrar</button>`;
}
function openHistory(){
  refreshHistorySnapshot();
  openSheet(historySheetHtml());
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
  ${burnedCardHtml()}
  ${balanceCardHtml()}
  <div class="info">💬 <b>Coach:</b> ${esc(coachTip())}</div>
  ${healthCardHtml()}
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
  ${runTodayCard()}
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
  let h=`<h1>Nutrición</h1><p class="sub">Plan semanal según tu objetivo y preferencias. Las recetas están en su propia pestaña.</p>
  <div class="seg"><button class="${nutritionView==="plan"?"active":""}" onclick="nutritionView='plan';render()">Plan semanal</button>
  <button class="${nutritionView==="compra"?"active":""}" onclick="nutritionView='compra';render()">Compra</button></div>`;
  if(nutritionView==="plan"){
    h+=`<div class="row" style="margin:14px 0"><button class="secondary small" onclick="regeneratePlanUI()">Regenerar plan</button></div>`;
    const warnings=(S.plan&&S.plan.warnings)||[];
    if(warnings.length)
      h+=`<div class="warn">📅 <b>Programación:</b><ul style="margin:6px 0 0">${warnings.map(w=>`<li>${esc(w.message)}</li>`).join("")}</ul></div>`;
    S.plan.days.forEach(day=>{
      const tot=day.meals.reduce((a,m)=>a+mealMacros(m).kcal,0);
      h+=`<div class="day-head"><h2 style="margin:0;text-transform:capitalize">${dayLabel(day.date)}${day.date===todayStr()?" · hoy":""}</h2><span class="chip"><b>${fmt(tot)}</b> kcal</span></div>`;
      h+=day.meals.map((m,i)=>mealCard(m,day.date,i,day.date===todayStr())).join("");
    });
  } else h+=viewCompra();
  return h;
}

function regeneratePlanUI(){
  generatePlan(); save(); render();
  const n=((S.plan&&S.plan.warnings)||[]).length;
  toast(n?`Plan regenerado · ⚠️ ${n} aviso(s) de programación, míralos arriba`
         :"Plan regenerado");
}
/* ================= v0.6.1: sección Recetas ================= */
function recipeCardHtml(r){
  return `<div class="card"><div class="row">
    ${recipeImgHtml(r,"thumb")}
    <div class="grow"><h3>${esc(r.name)} ${recipeBadge(r)}</h3>
    <div class="small-text">${esc(recipeMealsOf(r).join(" · "))}${r.minutes?" · "+r.minutes+" min":""} · por ración ${fmt(r.kcal)} kcal · P ${fmt(r.protein)} g · H ${fmt(r.carbs)} g · G ${fmt(r.fat)} g${r.fiber?` · Fibra ${fmt(r.fiber)} g`:""}${scheduleOf(r)?` · 📅 ${esc(scheduleLabel(scheduleOf(r)))}`:""}</div></div>
    </div>
    <div class="row" style="margin-top:10px;flex-wrap:wrap">
      <button class="secondary small" onclick="showRecipe('${r.id}',1)">Ver ficha</button>
      ${r.custom?`<button class="secondary small" onclick="openRecipeEditor('${r.id}')">Editar</button>`
                :`<button class="secondary small" onclick="adaptRecipe('${r.id}')">Adaptar</button>`}
    </div></div>`;
}
function viewRecetas(){
  const mine=(S.customRecipes||[]).length;
  const filters=["Todas",...RECIPE_MEALS,"Mías"];
  let h=`<h1>Recetas</h1><p class="sub">${RECIPES.length} predefinidas y ${mine} tuya${mine===1?"":"s"} (propias o adaptadas). Las tuyas salen en el selector al cambiar una comida del plan y en la lista de la compra cuando están en el plan. Todo se guarda solo en este móvil.</p>
  <button style="width:100%" onclick="openRecipeEditor(null)">➕ Crear receta nueva</button>
  <label>Buscar</label>
  <input type="search" placeholder="Nombre o ingrediente…" autocomplete="off" value="${esc(recipeSearchQuery)}"
    oninput="recipeSearchQuery=this.value;renderRecipeList()">
  <div class="filter-row">${filters.map(f=>
    `<button class="chip-btn ${recipeFilterMeal===f?"active":""}" onclick="recipeFilterMeal='${f}';render()">${f}${f==="Mías"&&mine?" ("+mine+")":""}</button>`).join("")}</div>
  <div id="recipe-list">${recipeListHtml()}</div>`;
  return h;
}
function recipeListHtml(){
  const all=allRecipes();
  if(recipeFilterMeal==="Mías"){
    const list=filterRecipes(S.customRecipes||[],"Todas",recipeSearchQuery)
      .sort((a,b)=>a.name.localeCompare(b.name,"es"));
    return list.length?list.map(recipeCardHtml).join("")
      :`<div class="card">Todavía no tienes recetas propias${recipeSearchQuery?" que coincidan con la búsqueda":""}. Crea una nueva o adapta una predefinida con el botón «Adaptar».</div>`;
  }
  if(recipeFilterMeal!=="Todas"){
    const list=filterRecipes(all,recipeFilterMeal,recipeSearchQuery)
      .sort((a,b)=>(b.custom?1:0)-(a.custom?1:0)||a.name.localeCompare(b.name,"es"));
    return `<h2>${esc(recipeFilterMeal)} <span class="small-text">(${list.length})</span></h2>`+
      (list.length?list.map(recipeCardHtml).join(""):`<div class="card">Ninguna receta coincide con la búsqueda.</div>`);
  }
  /* Todas: agrupadas por comida del día (una receta que sirve para varias
     comidas aparece en cada grupo). */
  let h="", any=false;
  RECIPE_MEALS.forEach(meal=>{
    const list=filterRecipes(all,meal,recipeSearchQuery)
      .sort((a,b)=>(b.custom?1:0)-(a.custom?1:0)||a.name.localeCompare(b.name,"es"));
    if(!list.length) return;
    any=true;
    h+=`<h2>${esc(meal)} <span class="small-text">(${list.length})</span></h2>`+list.map(recipeCardHtml).join("");
  });
  return any?h:`<div class="card">Ninguna receta coincide con «${esc(recipeSearchQuery)}».</div>`;
}
function renderRecipeList(){
  const el=$("#recipe-list"); if(el) el.innerHTML=recipeListHtml();
}

/* Editor de recetas propias/adaptadas. recipeEditor guarda el borrador:
   {mode:"new"|"edit"|"adapt", id (si edita), adaptedFrom, photo} */
let recipeEditor=null;
function openRecipeEditor(id){
  const existing=id?recipeById(id):null;
  if(existing&&!existing.custom){ adaptRecipe(id); return; }
  recipeEditor={mode:existing?"edit":"new",id:existing?existing.id:null,
    adaptedFrom:existing?existing.adaptedFrom:null,photo:existing?existing.image:"",
    note:existing?existing.note||"":"",macrosEstimated:!!(existing&&existing.macrosEstimated),
    origMacros:existing?[existing.kcal,existing.protein,existing.carbs,existing.fat]:null,
    ingredientRows:ingredientRowsFromLines(existing?existing.ingredients:[])};
  showRecipeForm(existing||{name:"",meals:["Comida"],minutes:"",ingredients:[],instructions:"",
    kcal:"",protein:"",carbs:"",fat:"",fiber:"",schedule:null,image:""});
}
function adaptRecipe(id){
  const source=recipeById(id); if(!source) return;
  const draft=cloneRecipeForAdapt(source,"custom-"+uid(),new Date().toISOString());
  draft.schedule=scheduleOf(source); /* hereda también la programación de la predefinida */
  recipeEditor={mode:"adapt",id:null,adaptedFrom:source.id,photo:draft.image,draftId:draft.id,
    note:draft.note||"",macrosEstimated:draft.macrosEstimated===true,
    origMacros:[draft.kcal,draft.protein,draft.carbs,draft.fat],
    ingredientRows:ingredientRowsFromLines(draft.ingredients)};
  showRecipeForm(draft);
  toast("Copia editable creada como borrador: ajusta y guarda");
}
/* Controles de programación semanal compartidos por el editor de recetas
   (prefijo rf) y la ficha «Programar» (prefijo ps). */
function scheduleFieldsHtml(prefix,schedule){
  const s=normalizeRecipeSchedule(schedule);
  const mode=s?s.mode:"none";
  const count=s&&s.mode==="daysPerWeek"?s.count:3;
  const days=s&&s.mode==="weekdays"?s.weekdays:[];
  return `<label>Programación semanal</label>
    <select id="${prefix}-sched-mode" onchange="toggleScheduleFields('${prefix}')">
      <option value="none" ${mode==="none"?"selected":""}>Sin programar (automática, como hasta ahora)</option>
      <option value="daysPerWeek" ${mode==="daysPerWeek"?"selected":""}>N días por semana (repartidos, sin seguidos si se puede)</option>
      <option value="weekdays" ${mode==="weekdays"?"selected":""}>Días concretos de la semana</option>
    </select>
    <div id="${prefix}-sched-count-wrap" ${mode==="daysPerWeek"?"":'style="display:none"'}>
      <label>Días por semana</label>
      <select id="${prefix}-sched-count">${[1,2,3,4,5,6,7].map(n=>
        `<option value="${n}" ${count===n?"selected":""}>${n}${n===7?" (todos los días)":""}</option>`).join("")}</select>
    </div>
    <div id="${prefix}-sched-days-wrap" ${mode==="weekdays"?"":'style="display:none"'}>
      <label>Días (L = lunes … D = domingo)</label>
      <div class="check-grid sched-days">${WEEKDAY_SHORT.map((label,i)=>
        `<label class="check-item"><input type="checkbox" class="check" id="${prefix}-sched-day-${i+1}" ${days.includes(i+1)?"checked":""}> ${label} · ${WEEKDAY_LONG[i]}</label>`).join("")}</div>
    </div>
    <p class="small-text">La programación se aplica al generar/regenerar el plan semanal (Nutrición → Regenerar plan). Si dos recetas programadas chocan en la misma comida y día, gana la de días concretos (y, entre iguales, la primera por orden alfabético) y la otra se avisa en Nutrición. Cambiar una comida a mano sigue siendo posible cualquier día.</p>`;
}
function toggleScheduleFields(prefix){
  const modeEl=$("#"+prefix+"-sched-mode"); if(!modeEl) return;
  const countWrap=$("#"+prefix+"-sched-count-wrap");
  const daysWrap=$("#"+prefix+"-sched-days-wrap");
  if(countWrap) countWrap.style.display=modeEl.value==="daysPerWeek"?"":"none";
  if(daysWrap) daysWrap.style.display=modeEl.value==="weekdays"?"":"none";
}
function readScheduleFromForm(prefix){
  const modeEl=$("#"+prefix+"-sched-mode");
  if(!modeEl||(modeEl.value!=="daysPerWeek"&&modeEl.value!=="weekdays")) return null;
  if(modeEl.value==="daysPerWeek"){
    const countEl=$("#"+prefix+"-sched-count");
    return {mode:"daysPerWeek",count:parseInt(countEl&&countEl.value)||0};
  }
  const weekdays=[];
  for(let d=1;d<=7;d++){
    const el=$("#"+prefix+"-sched-day-"+d);
    if(el&&el.checked) weekdays.push(d);
  }
  return {mode:"weekdays",weekdays};
}
/* «Programar» desde la ficha: vale para propias (recipe.schedule) y
   predefinidas (S.recipeSchedules[id], sin tocar la receta original). */
function openScheduleEditor(id){
  const r=recipeById(id); if(!r) return;
  openSheet(`<h2>📅 Programar receta</h2>
    <p class="sub"><b>${esc(r.name)}</b> · ${esc(recipeMealsOf(r).join(" · "))}. Ahora: ${esc(scheduleLabel(scheduleOf(r)))}.</p>
    ${scheduleFieldsHtml("ps",scheduleOf(r))}
    <div class="row" style="margin-top:14px;flex-wrap:wrap">
      <button onclick="saveScheduleForm('${r.id}')">Guardar programación</button>
      <button class="secondary" onclick="showRecipe('${r.id}')">Cancelar</button>
    </div>`);
}
function saveScheduleForm(id){
  const r=recipeById(id); if(!r) return;
  const schedule=readScheduleFromForm("ps");
  if(schedule&&schedule.mode==="weekdays"&&!schedule.weekdays.length){
    toast("Elige al menos un día de la semana, o déjala sin programar"); return;
  }
  if(r.custom){
    const i=(S.customRecipes||[]).findIndex(x=>x.id===id);
    if(i<0) return;
    S.customRecipes[i]=normalizeCustomRecipe(
      {...S.customRecipes[i],schedule,updatedAt:new Date().toISOString()},uid);
  }else{
    normalizeRecipeSchedulesState();
    if(schedule) S.recipeSchedules[id]=normalizeRecipeSchedule(schedule);
    else delete S.recipeSchedules[id];
  }
  save(); render(); showRecipe(id);
  toast(schedule?"Programación guardada: regenera el plan en Nutrición para aplicarla"
                :"Receta sin programar (automática)");
}
function showRecipeForm(r){
  const meals=recipeMealsOf(r);
  const title=recipeEditor.mode==="edit"?"Editar receta":recipeEditor.mode==="adapt"?"Adaptar receta":"Nueva receta";
  openSheet(`<h2>${title}</h2>
    <p class="sub">${recipeEditor.mode==="adapt"?"Es una copia tuya: la receta original no se toca.":"Se guarda solo en este móvil y entra en la copia JSON."}</p>
    <label>Nombre</label><input id="rf-name" value="${esc(r.name)}" placeholder="Ej.: Pollo con verduras de la abuela">
    <label>¿Para qué comida(s) del día sirve?</label>
    <div class="check-grid">${RECIPE_MEALS.map(m=>
      `<label class="check-item"><input type="checkbox" class="check" id="rf-meal-${m}" ${meals.includes(m)?"checked":""}> ${m}</label>`).join("")}</div>
    ${scheduleFieldsHtml("rf",r.schedule)}
    <div class="grid2">
      <div><label>Tiempo (min, opcional)</label><input id="rf-minutes" type="number" inputmode="numeric" min="0" value="${r.minutes||""}"></div>
      <div><label>Foto (opcional)</label>
        <label style="margin:0;background:var(--card2);border:1px solid var(--border);border-radius:10px;padding:10px 12px;color:var(--text);font-weight:600;cursor:pointer;display:block;text-align:center">
          Elegir foto<input type="file" accept="image/*" hidden onchange="onRecipePhoto(this)"></label></div>
    </div>
    <div id="rf-photo-preview" style="margin-top:10px">${recipePhotoPreviewHtml()}</div>
    <label>Ingredientes (cantidad + nombre, una fila por ingrediente)</label>
    <div id="rf-ingredient-rows">${ingredientRowsHtml()}</div>
    <button type="button" class="secondary small" style="margin-top:8px" onclick="addIngredientRow()">Añadir ingrediente</button>
    <p class="small-text">Cantidad con unidad si puedes («200 g», «1/2», «2 cucharadas»): así la lista de la compra suma cantidades. Sin cantidad saldrá «al gusto».</p>
    <label>Preparación (opcional)</label>
    <textarea id="rf-instructions" rows="4" placeholder="Cómo se prepara…">${esc(r.instructions||"")}</textarea>
    <h3 style="margin-top:16px">Kcal y macros por ración</h3>
    <div class="grid2">
      <div><label>kcal</label><input id="rf-kcal" type="number" inputmode="decimal" min="0" value="${r.kcal||""}"></div>
      <div><label>Proteína (g)</label><input id="rf-protein" type="number" inputmode="decimal" min="0" value="${r.protein||""}"></div>
      <div><label>Hidratos (g)</label><input id="rf-carbs" type="number" inputmode="decimal" min="0" value="${r.carbs||""}"></div>
      <div><label>Grasa (g)</label><input id="rf-fat" type="number" inputmode="decimal" min="0" value="${r.fat||""}"></div>
      <div><label>Fibra (g, opcional)</label><input id="rf-fiber" type="number" inputmode="decimal" min="0" value="${r.fiber===null||r.fiber===undefined?"":r.fiber}"></div>
    </div>
    ${r.note?`<p class="small-text">ℹ️ ${esc(r.note)}</p>`:""}
    <div class="row" style="margin-top:10px;flex-wrap:wrap">
      <button class="secondary small" onclick="calcRecipeKcal()">Calcular kcal desde macros (4·P + 4·H + 9·G)</button>
    </div>
    <p class="small-text">Si dejas las kcal a 0 y pones macros, se calculan solas al guardar.</p>
    <div class="row" style="margin-top:14px;flex-wrap:wrap">
      <button onclick="saveRecipeForm()">${recipeEditor.mode==="edit"?"Guardar cambios":"Guardar receta"}</button>
      <button class="secondary" onclick="recipeEditor=null;closeSheet()">Cancelar</button>
    </div>`);
}
/* v0.6.2: filas editables de ingredientes (cantidad + nombre, ✕, ↑/↓).
   El borrador vive en recipeEditor.ingredientRows; al guardar se serializa
   a las líneas de siempre. */
function ingredientRowsHtml(){
  const rows=(recipeEditor&&recipeEditor.ingredientRows)||[{qty:"",name:""}];
  return rows.map((r,i)=>`<div class="ing-row">
    <input class="ing-qty" value="${esc(r.qty)}" placeholder="200 g" aria-label="Cantidad del ingrediente ${i+1}">
    <input class="ing-name grow" value="${esc(r.name)}" placeholder="pechuga de pollo" aria-label="Nombre del ingrediente ${i+1}">
    <button type="button" class="secondary small ing-btn" onclick="moveIngredientRowUI(${i},-1)" ${i===0?"disabled":""} aria-label="Subir ingrediente">↑</button>
    <button type="button" class="secondary small ing-btn" onclick="moveIngredientRowUI(${i},1)" ${i===rows.length-1?"disabled":""} aria-label="Bajar ingrediente">↓</button>
    <button type="button" class="danger small ing-btn" onclick="removeIngredientRow(${i})" aria-label="Quitar ingrediente">✕</button>
  </div>`).join("");
}
function syncIngredientRowsFromDom(){
  if(!recipeEditor) return;
  if(typeof document.querySelectorAll!=="function") return;
  const els=document.querySelectorAll(".ing-row");
  if(!els||!els.length) return;
  recipeEditor.ingredientRows=[...els].map(el=>({
    qty:(el.querySelector(".ing-qty")||{}).value||"",
    name:(el.querySelector(".ing-name")||{}).value||""}));
}
function refreshIngredientRows(){
  const el=$("#rf-ingredient-rows");
  if(el) el.innerHTML=ingredientRowsHtml();
}
function addIngredientRow(){
  syncIngredientRowsFromDom();
  recipeEditor.ingredientRows.push({qty:"",name:""});
  refreshIngredientRows();
}
function removeIngredientRow(i){
  syncIngredientRowsFromDom();
  recipeEditor.ingredientRows.splice(i,1);
  if(!recipeEditor.ingredientRows.length) recipeEditor.ingredientRows=[{qty:"",name:""}];
  refreshIngredientRows();
}
function moveIngredientRowUI(i,dir){
  syncIngredientRowsFromDom();
  recipeEditor.ingredientRows=moveIngredientRow(recipeEditor.ingredientRows,i,dir);
  refreshIngredientRows();
}
function recipeIngredientsFromForm(){
  syncIngredientRowsFromDom();
  const rows=(recipeEditor&&recipeEditor.ingredientRows)||[];
  const lines=serializeIngredientRows(rows);
  if(lines.length) return lines;
  /* compatibilidad: formulario antiguo con textarea (tests v0.6.1) */
  const ta=$("#rf-ingredients");
  if(ta&&ta.value) return ta.value.split(/\r?\n/).map(x=>x.trim()).filter(Boolean);
  return lines;
}
function recipePhotoPreviewHtml(){
  if(!recipeEditor||!recipeEditor.photo) return `<p class="small-text">Sin foto: se mostrará un icono 🍽️. Si eliges una, se reduce antes de guardarla para no llenar el almacenamiento.</p>`;
  return `<img class="meal-img" src="${esc(recipeEditor.photo)}" alt="Foto de la receta">
    <button class="danger small" style="margin-top:8px" onclick="removeRecipePhoto()">Quitar foto</button>`;
}
function removeRecipePhoto(){
  if(recipeEditor) recipeEditor.photo="";
  const el=$("#rf-photo-preview"); if(el) el.innerHTML=recipePhotoPreviewHtml();
}
function onRecipePhoto(input){
  const file=input.files&&input.files[0]; if(!file||!recipeEditor) return;
  const img=new Image(), url=URL.createObjectURL(file);
  img.onload=()=>{
    /* Reduce a máx. 800 px de lado, JPEG; si aun así pesa mucho para
       localStorage, reintenta más pequeña. */
    const attempts=[[800,0.8],[600,0.72],[480,0.65]];
    let dataUrl="";
    for(const [maxSide,q] of attempts){
      const scale=Math.min(1,maxSide/Math.max(img.naturalWidth,img.naturalHeight));
      const c=document.createElement("canvas");
      c.width=Math.max(1,Math.round(img.naturalWidth*scale));
      c.height=Math.max(1,Math.round(img.naturalHeight*scale));
      c.getContext("2d").drawImage(img,0,0,c.width,c.height);
      dataUrl=c.toDataURL("image/jpeg",q);
      if(dataUrl.length<=380000) break;
    }
    URL.revokeObjectURL(url);
    recipeEditor.photo=dataUrl;
    const el=$("#rf-photo-preview"); if(el) el.innerHTML=recipePhotoPreviewHtml();
    toast("Foto lista (reducida a "+Math.round(dataUrl.length*3/4/1024)+" KB aprox.)");
  };
  img.onerror=()=>{ URL.revokeObjectURL(url); toast("No se pudo leer esa imagen"); };
  img.src=url;
}
function calcRecipeKcal(){
  const v=id=>parseFloat(($("#"+id).value||"0").replace(",","."))||0;
  const kcal=kcalFromMacros(v("rf-protein"),v("rf-carbs"),v("rf-fat"));
  $("#rf-kcal").value=kcal;
  toast(kcal?`Kcal calculadas: ${kcal}`:"Pon primero proteína, hidratos y grasa");
}
function saveRecipeForm(){
  if(!recipeEditor) return;
  const v=id=>parseFloat(($("#"+id).value||"0").replace(",","."))||0;
  const draft={name:$("#rf-name").value.trim(),
    meals:RECIPE_MEALS.filter(m=>$("#rf-meal-"+m).checked),
    minutes:v("rf-minutes"),
    ingredients:recipeIngredientsFromForm(),
    instructions:$("#rf-instructions").value.trim(),
    kcal:v("rf-kcal"),protein:v("rf-protein"),carbs:v("rf-carbs"),fat:v("rf-fat"),
    fiber:String(($("#rf-fiber")||{}).value||"").trim()===""?null:v("rf-fiber"),
    schedule:readScheduleFromForm("rf"),
    note:recipeEditor.note||"",macrosEstimated:recipeEditor.macrosEstimated===true,
    image:recipeEditor.photo||"",adaptedFrom:recipeEditor.adaptedFrom};
  if(!(draft.kcal>0)&&(draft.protein>0||draft.carbs>0||draft.fat>0))
    draft.kcal=kcalFromMacros(draft.protein,draft.carbs,draft.fat);
  /* si ajusta unos macros que eran estimados, la nota de estimación sobra */
  if(draft.macrosEstimated&&recipeEditor.origMacros&&
     [draft.kcal,draft.protein,draft.carbs,draft.fat]
       .some((x,i)=>Number(x)!==Number(recipeEditor.origMacros[i]))){
    draft.macrosEstimated=false; draft.note="";
  }
  const errors=validateRecipeDraft(draft);
  if(errors.length){ toast(errors[0]); return; }
  const now=new Date().toISOString();
  const prevCustom=JSON.stringify(S.customRecipes||[]);
  let saved;
  if(recipeEditor.mode==="edit"){
    const i=(S.customRecipes||[]).findIndex(r=>r.id===recipeEditor.id);
    if(i<0){ toast("Esa receta ya no existe"); return; }
    saved=normalizeCustomRecipe({...S.customRecipes[i],...draft,updatedAt:now},uid);
    S.customRecipes[i]=saved;
  }else{
    saved=normalizeCustomRecipe({...draft,id:recipeEditor.draftId||("custom-"+uid()),
      createdAt:now,updatedAt:now},uid);
    S.customRecipes=[...(S.customRecipes||[]),saved];
  }
  if(!save()){ /* cuota llena (foto grande): deshacer y dejar el formulario abierto */
    S.customRecipes=JSON.parse(prevCustom);
    toast("No cupo en el almacenamiento: quita la foto o elige una más pequeña y reintenta.");
    return;
  }
  recipeEditor=null;
  refreshShoppingIfExists();
  closeSheet(); render();
  toast(`Receta «${saved.name}» guardada`);
}
function deleteCustomRecipe(id){
  const r=(S.customRecipes||[]).find(x=>x.id===id);
  if(!r){ toast("Las recetas predefinidas no se pueden borrar"); return; }
  ensurePlan();
  const inPlan=S.plan.days.some(d=>d.meals.some(m=>m.recipeId===id));
  if(!confirm(`¿Borrar tu receta «${r.name}»?${inPlan?" Está en el plan: esas comidas se sustituirán por otra receta de la misma comida.":""} No se puede deshacer.`)) return;
  S.customRecipes=S.customRecipes.filter(x=>x.id!==id);
  if(S.recipeSchedules) delete S.recipeSchedules[id];
  if(S.plan&&Array.isArray(S.plan.warnings))
    S.plan.warnings=S.plan.warnings.filter(w=>w.recipeId!==id);
  let replaced=0;
  if(inPlan){
    replaced=replaceRecipeInPlan(S.plan.days,id,
      slot=>{ const list=autoRecipesForSlot(slot); return list.length?list[0]:null; },
      (m,rep)=>{ m.serving=servingFor(rep,m.slot); });
  }
  save(); refreshShoppingIfExists(); closeSheet(); render();
  toast(replaced?`Receta borrada y ${replaced} comida(s) del plan sustituidas`:"Receta borrada");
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
  if(runRec) return viewRunRecording();
  if(S.activeSession) return viewSession();
  let h=`<h1>Entreno</h1><p class="sub">Gym y running en el mismo plan semanal, más la biblioteca de ejercicios.</p>
  <div class="seg"><button class="${trainingView==="dias"?"active":""}" onclick="trainingView='dias';render()">Mis días</button>
  <button class="${trainingView==="biblio"?"active":""}" onclick="trainingView='biblio';render()">Biblioteca</button></div><div style="height:12px"></div>`;
  if(trainingView==="biblio"){
    h+=EXERCISES.map(e=>`<div class="card"><div class="row"><img class="thumb exercise-click" src="${exerciseImage(e)}" alt="Foto de ${esc(e.name)}. Toca para verla a pantalla completa" loading="lazy" onclick="openExerciseViewer('${e.id}')">
      <div class="grow"><h3>${esc(e.name)}</h3><div class="small-text">${esc(e.muscle)} · ${esc(e.equipment)}</div></div>
      <button class="secondary small" onclick="showExercise('${e.id}')">Cómo se hace</button></div></div>`).join("");
    return h;
  }
  h+=viewRunningSection();
  h+="<h2>Días de gym</h2>";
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
  S.activeSession={id:uid(),date:todayStr(),startedAt:new Date().toISOString(),dayName:day.name,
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
  if(s.startedAt) s.durationSec=Math.max(0,Math.round((Date.now()-Date.parse(s.startedAt))/1000));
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
  ${viewRunProgress()}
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
  ${healthSectionHtml()}
  ${stravaImportHtml("strava-file-perfil")}
  <div class="card"><h3>Copia de seguridad</h3>
    <p class="small-text">Exporta un JSON con tu perfil, plan, recetas propias/adaptadas (con sus fotos, fibra y programación semanal), histórico calórico por días, registros, foto, sesiones de running planificadas, carreras con sus recorridos y datos de salud importados. Guárdalo fuera del iPhone: si borras la app o los datos de Safari, esta copia es tu respaldo. Si restauras una copia antigua sin histórico, el histórico actual de este móvil se conserva.</p>
    <div class="row" style="flex-wrap:wrap"><button class="secondary small" onclick="exportJSON()">Exportar copia JSON</button>
    <label style="margin:0;background:var(--card2);border:1px solid var(--border);border-radius:10px;padding:8px 12px;color:var(--text);font-weight:600;cursor:pointer">
      Importar copia<input type="file" accept="application/json,.json" hidden onchange="importJSON(this)"></label></div></div>
  <div class="card"><h3>🏃 Privacidad del running</h3>
    <p class="small-text">Tus recorridos GPS se guardan <b>solo en este móvil</b> (localStorage), igual que el resto de tus datos: Björn Fit no tiene servidor ni cuentas y no sube tus carreras a ningún sitio. Lo único que se descarga de internet son las teselas del mapa de OpenStreetMap para dibujar el fondo; eso muestra a OpenStreetMap la zona aproximada del mapa que estás viendo (como cualquier web con mapa), pero no tu recorrido ni tu identidad. Ojo: la copia JSON exportada sí incluye tus carreras y recorridos, así que guárdala como un archivo privado.</p></div>
  <div class="card"><h3>Acerca de Björn Fit</h3>
    <img class="promo" src="assets/promo_bjorn_fit.webp" alt="Foto promocional de Björn Fit" loading="lazy">
    <p class="small-text">Imagen promocional aportada por Ivan. Fotos de comidas y ejercicios generadas con IA a partir de fotos aportadas por Ivan; la técnica mostrada es orientativa y no sustituye instrucción profesional. Björn Fit PWA v0.6.4 · funciona sin conexión tras la primera carga (el mapa de running necesita conexión para descargar teselas de © OpenStreetMap contributors).</p></div>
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
  refreshHistorySnapshot(); /* la copia lleva el snapshot de hoy al día */
  const blob=new Blob([JSON.stringify({app:"BjornFitPWA",version:1,appVersion:"0.6.4",exportedAt:new Date().toISOString(),state:S},null,1)],{type:"application/json"});
  const a=document.createElement("a"); a.href=URL.createObjectURL(blob);
  a.download="bjornfit-copia-"+todayStr()+".json"; a.click(); setTimeout(()=>URL.revokeObjectURL(a.href),4000);
}
function importJSON(input){
  const file=input.files&&input.files[0]; if(!file) return;
  file.text().then(t=>{
    try{ const data=JSON.parse(t), st=data.state||data;
      if(!st.profile) throw 0;
      if(runRec){ stopRunWatch(); stopRunTimer(); releaseRunWakeLock(); runRec=null; clearRunDraft(); }
      /* Copia antigua sin histórico (ni programación de predefinidas): se
         conserva lo que ya hay en este móvil, no se borra. */
      const prevHistory=S.history, prevSchedules=S.recipeSchedules;
      S=Object.assign(defaultState(),st); S.profile=Object.assign(defaultState().profile,st.profile);
      if(!st.history) S.history=prevHistory;
      if(!st.recipeSchedules) S.recipeSchedules=prevSchedules;
      normalizeRecipesState();
      normalizeRunningState();
      normalizeHealthState();
      normalizeRecipeSchedulesState();
      normalizeHistoryState();
      ensureSeededIvanRecipes(); /* copia anterior a v0.6.3: siembra una vez */
      S.onboarded=true; save(); render(); toast("Copia restaurada");
    }catch(e){ toast("Ese archivo no es una copia válida de Björn Fit"); }
  });
}
function wipeData(){
  if(confirm("¿Borrar perfil, plan, recetas propias/adaptadas, histórico calórico, registros, sesiones, carreras con sus recorridos, datos de salud y foto de este iPhone? No se puede deshacer.")){
    if(runRec){ stopRunWatch(); stopRunTimer(); releaseRunWakeLock(); runRec=null; }
    clearRunDraft();
    localStorage.removeItem(LS_KEY); S=defaultState();
    ensureSeededIvanRecipes(); tab="hoy"; render();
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
/* ================= v0.5.1: running con GPS =================
   Sesiones planificadas (S.runPlans) y carreras (S.runs) en el mismo
   localStorage. Recorridos solo en este dispositivo; el mapa descarga
   teselas de OpenStreetMap (atribución visible) sin librerías. */
/* RUN-PURE-START: funciones puras (sin DOM) probadas en Node extrayendo este bloque */
function haversineM(lat1,lon1,lat2,lon2){
  const R=6371000, rad=d=>d*Math.PI/180;
  const dLat=rad(lat2-lat1), dLon=rad(lon2-lon1);
  const a=Math.sin(dLat/2)**2+Math.cos(rad(lat1))*Math.cos(rad(lat2))*Math.sin(dLon/2)**2;
  return 2*R*Math.asin(Math.min(1,Math.sqrt(a)));
}
/* Filtrado GPS: precisión >30 m fuera (salvo primer punto), velocidad
   implícita >12 m/s fuera, desplazamientos <2 m fuera. prev=[lat,lon,t]. */
function acceptRunPoint(prev,cand,opts={}){
  if(!cand||!isFinite(cand.lat)||!isFinite(cand.lon)||Math.abs(cand.lat)>90||Math.abs(cand.lon)>180)
    return {accept:false,reason:"coords",distM:0};
  if(!opts.isFirst&&isFinite(cand.accuracy)&&cand.accuracy>30)
    return {accept:false,reason:"accuracy",distM:0};
  if(!prev) return {accept:true,reason:"first",distM:0};
  if(opts.needAnchor) return {accept:true,reason:"anchor",distM:0}; /* primer punto tras pausa: no suma distancia */
  const distM=haversineM(prev[0],prev[1],cand.lat,cand.lon);
  if(distM<2) return {accept:false,reason:"still",distM};
  const dt=(cand.t-prev[2])/1000;
  if(!(dt>0)) return {accept:false,reason:"time",distM};
  if(distM/dt>12) return {accept:false,reason:"speed",distM};
  return {accept:true,reason:"ok",distM};
}
function routeDistanceM(points){
  let total=0;
  for(let i=1;i<(points||[]).length;i++)
    total+=haversineM(points[i-1][0],points[i-1][1],points[i][0],points[i][1]);
  return total;
}
function paceSecPerKm(distanceM,durationSec){
  return distanceM>0&&durationSec>0?durationSec/(distanceM/1000):null;
}
function formatDuration(sec){
  sec=Math.max(0,Math.round(sec||0));
  const h=Math.floor(sec/3600), m=Math.floor(sec%3600/60), s=sec%60;
  const mm=h?String(m).padStart(2,"0"):String(m);
  return (h?h+":":"")+mm+":"+String(s).padStart(2,"0");
}
function formatPace(secPerKm){
  if(!isFinite(secPerKm)||secPerKm<=0) return "—";
  const t=Math.round(secPerKm);
  return Math.floor(t/60)+":"+String(t%60).padStart(2,"0")+" /km";
}
function formatKm(m,d=2){ return ((m||0)/1000).toFixed(d).replace(".",",")+" km"; }
/* Ritmo actual aprox.: distancia/tiempo de los puntos de los últimos 30 s. */
function currentPaceSecPerKm(points,nowMs,windowMs=30000){
  if(!points||points.length<2) return null;
  const last=points[points.length-1];
  if(nowMs-last[2]>15000) return null; /* parado o sin señal reciente */
  const idx=points.findIndex(p=>p[2]>=nowMs-windowMs);
  if(idx<0||idx>=points.length-1) return null;
  const dt=(last[2]-points[idx][2])/1000;
  const dist=routeDistanceM(points.slice(idx));
  if(dt<5||dist<10) return null;
  return paceSecPerKm(dist,dt);
}
function runAddDaysStr(dateStr,n){
  const [y,m,d]=dateStr.split("-").map(Number);
  const dt=new Date(Date.UTC(y,m-1,d+n));
  return dt.toISOString().slice(0,10);
}
function runWeekStartStr(dateStr){ /* lunes de la semana de dateStr (YYYY-MM-DD) */
  const [y,m,d]=dateStr.split("-").map(Number);
  const dt=new Date(Date.UTC(y,m-1,d));
  const dow=(dt.getUTCDay()+6)%7; /* 0=lunes */
  return runAddDaysStr(dateStr,-dow);
}
function runWeekdayMon1(dateStr){ /* 1=lunes ... 7=domingo */
  const [y,m,d]=dateStr.split("-").map(Number);
  return (new Date(Date.UTC(y,m-1,d)).getUTCDay()+6)%7+1;
}
function weeklyRunTotals(runs,refDateStr){
  const weekStart=runWeekStartStr(refDateStr), weekEnd=runAddDaysStr(weekStart,6);
  let count=0,distanceM=0,durationSec=0;
  (runs||[]).forEach(r=>{
    const date=r.date||String(r.startedAt||"").slice(0,10);
    if(date>=weekStart&&date<=weekEnd){ count++; distanceM+=r.distanceM||0; durationSec+=r.durationSec||0; }
  });
  return {weekStart,weekEnd,count,distanceM,durationSec,paceSecPerKm:paceSecPerKm(distanceM,durationSec)};
}
/* Web Mercator: coordenadas del mundo en píxeles para un zoom dado. */
function mercatorXY(lat,lon,zoom){
  const size=256*Math.pow(2,zoom);
  const clamped=Math.max(-85.05112878,Math.min(85.05112878,lat));
  const s=Math.sin(clamped*Math.PI/180);
  return {x:(lon+180)/360*size, y:(0.5-Math.log((1+s)/(1-s))/(4*Math.PI))*size};
}
/* v0.6.2: detalle de carrera. Puntos [lat,lon,t,alt?,hr?] (alt/hr pueden ser
   null; los puntos antiguos de 3 elementos siguen valiendo). */
function pointAlt(p){ return p&&isFinite(p[3])?Number(p[3]):null; }
function pointHr(p){ return p&&isFinite(p[4])&&p[4]>0?Number(p[4]):null; }
/* Desnivel con histéresis de 3 m: solo acumula cuando la altitud se aleja
   >=3 m de la referencia, para no sumar el ruido del GPS. Sin altitud
   suficiente devuelve null («sin datos de altitud»). */
function elevationGainLoss(points,hysteresisM=3){
  const alts=(points||[]).map(pointAlt).filter(a=>a!==null);
  if(alts.length<2) return null;
  let gain=0,loss=0,ref=alts[0];
  for(let i=1;i<alts.length;i++){
    const diff=alts[i]-ref;
    if(diff>=hysteresisM){ gain+=diff; ref=alts[i]; }
    else if(diff<=-hysteresisM){ loss+=-diff; ref=alts[i]; }
  }
  return {gainM:Math.round(gain),lossM:Math.round(loss)};
}
/* Tiempo en movimiento = duración total menos huecos >60 s entre puntos
   (pausas estimadas). Sin puntos, en movimiento = total. */
function movingTimeAndPauses(points,durationSec){
  const total=Math.max(0,Number(durationSec)||0);
  const pts=Array.isArray(points)?points:[];
  if(pts.length<2) return {movingSec:total,pauseCount:0,pauseSec:0,pauses:[]};
  let pauseSec=0; const pauses=[];
  for(let i=1;i<pts.length;i++){
    const gap=(pts[i][2]-pts[i-1][2])/1000;
    if(gap>60){ pauseSec+=gap; pauses.push({atMs:pts[i-1][2],gapSec:Math.round(gap)}); }
  }
  return {movingSec:Math.max(0,total-pauseSec),pauseCount:pauses.length,
          pauseSec:Math.round(pauseSec),pauses};
}
/* Parciales por km interpolando el tiempo al cruzar cada km. Incluye el
   parcial final incompleto si quedan >=100 m. */
function kmSplits(points){
  const pts=Array.isArray(points)?points:[];
  if(pts.length<2) return [];
  const splits=[]; let cumM=0,nextKm=1000,lastSplitMs=pts[0][2];
  for(let i=1;i<pts.length;i++){
    const segM=haversineM(pts[i-1][0],pts[i-1][1],pts[i][0],pts[i][1]);
    const segMs=pts[i][2]-pts[i-1][2];
    while(segM>0&&cumM+segM>=nextKm){
      const frac=(nextKm-cumM)/segM;
      const crossMs=pts[i-1][2]+frac*segMs;
      const splitSec=(crossMs-lastSplitMs)/1000;
      splits.push({km:nextKm/1000,distanceM:1000,splitSec:Math.round(splitSec),
        elapsedSec:Math.round((crossMs-pts[0][2])/1000),
        paceSecPerKm:splitSec>0?splitSec:null,partial:false});
      lastSplitMs=crossMs; nextKm+=1000;
    }
    cumM+=segM;
  }
  const restM=cumM-(nextKm-1000);
  if(restM>=100&&splits.length){
    const splitSec=(pts[pts.length-1][2]-lastSplitMs)/1000;
    splits.push({km:Math.round(cumM/10)/100,distanceM:Math.round(restM),
      splitSec:Math.round(splitSec),
      elapsedSec:Math.round((pts[pts.length-1][2]-pts[0][2])/1000),
      paceSecPerKm:splitSec>0&&restM>0?splitSec/(restM/1000):null,partial:true});
  }
  return splits;
}
function avgSpeedKmh(distanceM,durationSec){
  return distanceM>0&&durationSec>0?(distanceM/1000)/(durationSec/3600):null;
}
function heartRateFromPoints(points){
  const hrs=(points||[]).map(pointHr).filter(h=>h!==null);
  if(!hrs.length) return {avgHeartRate:null,maxHeartRate:null};
  return {avgHeartRate:Math.round(hrs.reduce((a,b)=>a+b,0)/hrs.length),
          maxHeartRate:Math.max(...hrs)};
}
/* RUN-PURE-END */
/* ================= v0.6.2: calorías gastadas, deduplicación y Strava =================
   Una misma sesión puede existir en la app (GPS/manual/fuerza), en Salud
   (reloj) y en Strava (archivo importado): se cuenta UNA vez.
   Kcal de una sesión única: Salud/reloj > Strava > estimación neta.
   Estimaciones netas (sobre el basal, que va aparte):
     running  = 0,95 * peso * km   (sin distancia: 0,14 * peso * minutos)
     fuerza   = 4,0 * peso * horas (duración real; si falta o es implausible
                <5 min o >4 h, 45 min)
     otra     = 4,0 * peso * horas
   «Calorías gastadas» de hoy:
     basalSoFar = BMR * minutosTranscurridosDelDía/1440 (cap 1)
     otraActividad: si hay calorías activas totales de Salud del día:
       - sessionsKnown (la importación traía las sesiones de ese día, aunque
         cero): otra = max(0, totalSalud − kcal sesiones externas de Salud)
       - si no: otra = max(0, totalSalud − kcal de TODAS las sesiones únicas)
         [anti-duplicado conservador: el total de Salud ya incluye lo que
          registraste en la app si el reloj lo vio]
     sin total de Salud pero con pasos:
       otra = max(0, pasos − distanciaRunningMetros/0,8) * peso * 0,00045
     sin nada: 0 (la UI indica sin datos de actividad).
     total = basalSoFar + fuerza + running + otra
       (otra = sesiones de otra categoría + otraActividad/pasos)
     día completo estimado = BMR + fuerza + running + otra */
/* ENERGY-PURE-START: funciones puras (sin DOM) probadas en Node extrayendo este bloque */
function sessionCategory(type){
  const t=String(type||"").toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g,"");
  if(/run|carrera|jog|trote/.test(t)) return "running";
  if(/strength|fuerza|pesas|weight|muscul|gym|entrenamiento de fuerza/.test(t)) return "strength";
  return "other";
}
function parseSessionStartMs(start,date){
  if(start===null||start===undefined||start==="") return null;
  if(typeof start==="number"&&isFinite(start)) return start;
  const s=String(start).trim();
  if(/^\d{1,2}:\d{2}(:\d{2})?$/.test(s)&&date){
    const ms=Date.parse(date+"T"+s.padStart(5,"0")+(s.length===5?":00":""));
    return isFinite(ms)?ms:null;
  }
  const ms=Date.parse(s);
  return isFinite(ms)?ms:null;
}
function isBjornFitHealthId(id){ return String(id||"").startsWith("bjornfit-"); }
/* Representación común de una sesión para deduplicar y contar kcal.
   origin: 'app' | 'strava' | 'health'. startMs null si no se conoce la hora
   (manual sin hora, fuerza antigua sin startedAt, salud sin start). */
function unifiedAppRun(r){
  const source=r.source||(r.manual?"manual":"app");
  return {key:"run:"+r.id,refId:r.id,kind:"run",
    origin:source==="strava"?"strava":"app",category:"running",
    date:r.date||String(r.startedAt||"").slice(0,10),
    startMs:source==="manual"?null:parseSessionStartMs(r.startedAt,null),
    durationSec:r.durationSec>0?r.durationSec:null,
    distanceM:r.distanceM>0?r.distanceM:null,
    kcal:r.caloriesKcal>0?r.caloriesKcal:null,
    kcalSource:r.caloriesKcal>0?(source==="strava"?"strava":"app"):null,
    avgHeartRate:r.avgHeartRate||null,maxHeartRate:r.maxHeartRate||null};
}
function unifiedStrengthSession(s){
  return {key:"session:"+s.id,refId:s.id,kind:"strength",origin:"app",
    category:"strength",date:s.date||String(s.startedAt||"").slice(0,10),
    startMs:parseSessionStartMs(s.startedAt,null),
    durationSec:s.durationSec>0?s.durationSec:null,distanceM:null,
    kcal:s.caloriesKcal>0?s.caloriesKcal:null,
    kcalSource:s.caloriesKcal>0?"app":null,
    avgHeartRate:s.avgHeartRate||null,maxHeartRate:s.maxHeartRate||null};
}
function unifiedHealthWorkout(w){
  return {key:"health:"+(w.id||w.date+"|"+w.type+"|"+(w.start||"")),refId:w.id||null,
    kind:"health",origin:"health",category:sessionCategory(w.type),
    date:w.date,startMs:parseSessionStartMs(w.start,w.date),
    durationSec:w.durationMinutes>0?w.durationMinutes*60:null,
    distanceM:w.distanceKm>0?w.distanceKm*1000:null,
    kcal:w.activeKcal>0?w.activeKcal:null,
    kcalSource:w.activeKcal>0?"health":null,
    avgHeartRate:w.avgHeartRate||null,maxHeartRate:w.maxHeartRate||null};
}
function relDiffOk(a,b,maxRel,maxAbs){
  if(!(a>0)||!(b>0)) return true; /* si falta un dato, no bloquea */
  const diff=Math.abs(a-b);
  return diff<=maxAbs||diff/Math.max(a,b)<=maxRel;
}
/* ¿Son la misma sesión? Misma categoría y:
   (a) ambas con hora de inicio: solape >0 o inicios a <=30 min, con
       distancia compatible (<=20 % o <=0,5 km si ambas) y duración
       compatible (<=35 % o <=10 min si ambas); un solape >50 % de la más
       corta empareja aunque difieran más.
   (b) alguna sin hora (la externa sin hora, o la de la app: manual/fuerza
       antigua): mismo día y categoría, duración <=20 % o <=5 min si ambas
       la tienen y, en running, distancia <=20 % o <=0,5 km si ambas.
   Devuelve puntuación (mayor = mejor) o -1 si no emparejan. */
function sessionMatchScore(a,b){
  if(!a||!b||a.category!==b.category) return -1;
  const durA=a.durationSec||0,durB=b.durationSec||0;
  if(a.startMs!==null&&a.startMs!==undefined&&b.startMs!==null&&b.startMs!==undefined){
    const endA=a.startMs+durA*1000,endB=b.startMs+durB*1000;
    const overlapMs=Math.max(0,Math.min(endA,endB)-Math.max(a.startMs,b.startMs));
    const startDiffMin=Math.abs(a.startMs-b.startMs)/60000;
    if(!(overlapMs>0||startDiffMin<=30)) return -1;
    const shorterSec=Math.min(durA,durB);
    const bigOverlap=shorterSec>0&&overlapMs/1000>0.5*shorterSec;
    if(!bigOverlap){
      if(!relDiffOk(a.distanceM,b.distanceM,0.20,500)) return -1;
      if(!relDiffOk(durA,durB,0.35,600)) return -1;
    }
    let score=100-startDiffMin;
    if(shorterSec>0) score+=50*(overlapMs/1000/shorterSec);
    if(a.distanceM>0&&b.distanceM>0)
      score-=20*Math.abs(a.distanceM-b.distanceM)/Math.max(a.distanceM,b.distanceM);
    if(durA>0&&durB>0) score-=10*Math.abs(durA-durB)/Math.max(durA,durB);
    return score;
  }
  if(!a.date||a.date!==b.date) return -1;
  if(durA>0&&durB>0&&!relDiffOk(durA,durB,0.20,300)) return -1;
  if(a.category==="running"&&!relDiffOk(a.distanceM,b.distanceM,0.20,500)) return -1;
  let score=40;
  if(durA>0&&durB>0) score-=10*Math.abs(durA-durB)/Math.max(durA,durB);
  if(a.distanceM>0&&b.distanceM>0)
    score-=20*Math.abs(a.distanceM-b.distanceM)/Math.max(a.distanceM,b.distanceM);
  return score;
}
/* Emparejamiento voraz por mejor puntuación, uno a uno. */
function matchSessions(internalList,externalList){
  const pairs=[];
  (internalList||[]).forEach((a,i)=>(externalList||[]).forEach((b,j)=>{
    const score=sessionMatchScore(a,b);
    if(score>=0) pairs.push({i,j,score});
  }));
  pairs.sort((x,y)=>y.score-x.score);
  const usedI=new Set(),usedE=new Set(),matches=[];
  pairs.forEach(p=>{
    if(usedI.has(p.i)||usedE.has(p.j)) return;
    usedI.add(p.i); usedE.add(p.j);
    matches.push({internal:internalList[p.i],external:externalList[p.j],score:p.score});
  });
  return {matches,
    unmatchedInternal:(internalList||[]).filter((_,i)=>!usedI.has(i)),
    unmatchedExternal:(externalList||[]).filter((_,j)=>!usedE.has(j))};
}
function estimateSessionKcal(category,weightKg,durationSec,distanceM){
  const w=Number(weightKg)||0;
  if(!(w>0)) return 0;
  if(category==="running"){
    if(distanceM>0) return 0.95*w*(distanceM/1000);
    if(durationSec>0) return 0.14*w*(durationSec/60);
    return 0;
  }
  if(category==="strength"){
    const plausible=durationSec>=300&&durationSec<=4*3600;
    return 4.0*w*((plausible?durationSec:45*60)/3600);
  }
  return durationSec>0?4.0*w*(durationSec/3600):0;
}
/* Sesión única tras deduplicar: kcal Salud > Strava > estimación; el
   recorrido es el de la app; la FC, la de Salud/Strava si falta en la app. */
function uniqueSession(internal,external,weightKg){
  const base=internal||external;
  const category=base.category;
  const durationSec=(internal&&internal.durationSec)||(external&&external.durationSec)||null;
  const distanceM=(internal&&internal.distanceM)||(external&&external.distanceM)||null;
  let kcal=null,kcalSource=null;
  if(external&&external.kcal>0){ kcal=external.kcal; kcalSource="health"; }
  else if(internal&&internal.kcal>0){ kcal=internal.kcal; kcalSource=internal.kcalSource||internal.origin; }
  else if(external&&external.kcal>0){ kcal=external.kcal; kcalSource=external.origin; }
  if(kcal===null){ kcal=estimateSessionKcal(category,weightKg,durationSec,distanceM);
    kcalSource="estimación"; }
  return {category,date:base.date,internal:internal||null,external:external||null,
    durationSec,distanceM,kcal,kcalSource,
    avgHeartRate:(internal&&internal.avgHeartRate)||(external&&external.avgHeartRate)||null,
    maxHeartRate:(internal&&internal.maxHeartRate)||(external&&external.maxHeartRate)||null};
}
function deduplicateDaySessions(internalList,healthWorkouts,weightKg){
  const external=(healthWorkouts||[])
    .filter(w=>!isBjornFitHealthId(w.id))
    .map(unifiedHealthWorkout);
  const {matches,unmatchedInternal,unmatchedExternal}=matchSessions(internalList,external);
  const uniques=[];
  matches.forEach(m=>uniques.push(uniqueSession(m.internal,m.external,weightKg)));
  unmatchedInternal.forEach(s=>uniques.push(uniqueSession(s,null,weightKg)));
  unmatchedExternal.forEach(s=>uniques.push(uniqueSession(null,s,weightKg)));
  return {uniques,matches,external};
}
/* input: {bmr,weightKg,date,minutesElapsed,runs,sessions,healthWorkouts,
   healthDay} — runs/sessions/healthWorkouts pueden traer más días; se
   filtran por date (una sesión emparejada cuenta si alguna de sus dos
   copias es de ese día). */
function computeBurnedCalories(input){
  const bmr=Number(input.bmr)||0, weightKg=Number(input.weightKg)||0;
  const date=input.date;
  const minutesElapsed=Math.max(0,Math.min(1440,Number(input.minutesElapsed)||0));
  const basalSoFar=bmr*Math.min(1,minutesElapsed/1440);
  const internal=[...(input.runs||[]).map(unifiedAppRun),
                  ...(input.sessions||[]).map(unifiedStrengthSession)];
  const healthOfDay=(input.healthWorkouts||[]).filter(w=>w.date===date);
  const {uniques}=deduplicateDaySessions(
    internal.filter(s=>s.date===date),healthOfDay,weightKg);
  /* sesiones de la app de hoy emparejadas con salud de hoy ya están dentro;
     las externas de hoy sin pareja también */
  let strengthKcal=0,runningKcal=0,otherSessionKcal=0,runningDistanceM=0;
  uniques.forEach(u=>{
    if(u.category==="strength") strengthKcal+=u.kcal;
    else if(u.category==="running"){ runningKcal+=u.kcal; runningDistanceM+=u.distanceM||0; }
    else otherSessionKcal+=u.kcal;
  });
  const day=input.healthDay||null;
  const healthActiveKcal=day&&day.activeKcal!==null&&day.activeKcal!==undefined&&day.activeKcal>=0
    ?Number(day.activeKcal):null;
  const steps=day&&day.steps!==null&&day.steps!==undefined?Number(day.steps):null;
  let otherActivityKcal=0,otherSource="sin-datos";
  if(healthActiveKcal!==null){
    if(day.sessionsKnown){
      const externalHealthKcal=uniques
        .filter(u=>u.external)
        .reduce((a,u)=>a+(u.external.kcal>0?u.external.kcal:u.kcal),0);
      otherActivityKcal=Math.max(0,healthActiveKcal-externalHealthKcal);
      otherSource="salud-sessionsKnown";
    }else{
      const allSessionsKcal=strengthKcal+runningKcal+otherSessionKcal;
      otherActivityKcal=Math.max(0,healthActiveKcal-allSessionsKcal);
      otherSource="salud";
    }
  }else if(steps!==null&&steps>0){
    otherActivityKcal=Math.max(0,steps-runningDistanceM/0.8)*weightKg*0.00045;
    otherSource="pasos";
  }
  const otherKcal=otherSessionKcal+otherActivityKcal;
  const hasActivityData=healthActiveKcal!==null||(steps!==null&&steps>0)||uniques.length>0;
  return {basalSoFar,strengthKcal,runningKcal,otherSessionKcal,otherActivityKcal,
    otherKcal,otherSource,hasActivityData,uniques,runningDistanceM,
    total:basalSoFar+strengthKcal+runningKcal+otherKcal,
    fullDayEstimate:bmr+strengthKcal+runningKcal+otherKcal};
}
/* --- Strava por archivo (GPX/TCX), sin credenciales ni API --- */
function stableHash(str){
  let h1=0x811c9dc5,h2=0x01000193;
  for(let i=0;i<str.length;i++){
    h1=Math.imul(h1^str.charCodeAt(i),0x01000193)>>>0;
    h2=Math.imul(h2+str.charCodeAt(i)*(i+1),0x85ebca6b)>>>0;
  }
  return h1.toString(16).padStart(8,"0")+h2.toString(16).padStart(8,"0");
}
function xmlTagText(block,tag){
  const m=String(block).match(new RegExp("<(?:[A-Za-z0-9_]+:)?"+tag+"[^>]*>([^<]*)</(?:[A-Za-z0-9_]+:)?"+tag+">","i"));
  return m?m[1].trim():null;
}
function xmlAttr(tagText,attr){
  const m=String(tagText).match(new RegExp(attr+"\\s*=\\s*\"([^\"]*)\"","i"))||
          String(tagText).match(new RegExp(attr+"\\s*=\\s*'([^']*)'","i"));
  return m?m[1]:null;
}
function stravaRunFromParsed(parsed){
  const points=parsed.points||[];
  const hr=heartRateFromPoints(points);
  const elev=elevationGainLoss(points);
  const distanceM=parsed.distanceM>0?Math.round(parsed.distanceM):Math.round(routeDistanceM(points));
  let durationSec=parsed.durationSec>0?Math.round(parsed.durationSec):0;
  if(!durationSec&&points.length>1)
    durationSec=Math.round((points[points.length-1][2]-points[0][2])/1000);
  const startedAt=parsed.startedAt||(points.length?new Date(points[0][2]).toISOString():null);
  if(!startedAt||!(durationSec>0)&&!(distanceM>0)) return null;
  const externalId="strava-"+stableHash(startedAt+"|"+distanceM+"|"+durationSec);
  return {title:parsed.title||"",sport:parsed.sport||"running",
    category:sessionCategory(parsed.sport||"running"),
    startedAt,date:startedAt.slice(0,10),durationSec,distanceM,
    paceSecPerKm:paceSecPerKm(distanceM,durationSec),points,
    manual:false,source:"strava",externalId,
    elevationGainM:elev?elev.gainM:null,elevationLossM:elev?elev.lossM:null,
    avgHeartRate:parsed.avgHeartRate||hr.avgHeartRate,
    maxHeartRate:parsed.maxHeartRate||hr.maxHeartRate,
    caloriesKcal:parsed.caloriesKcal>0?Math.round(parsed.caloriesKcal):null};
}
function parseGpx(text){
  const trk=String(text).match(/<trk[\s\S]*?<\/trk>/i);
  const scope=trk?trk[0]:String(text);
  const title=xmlTagText(scope,"name")||xmlTagText(text,"name")||"";
  const sport=xmlTagText(scope,"type")||"running";
  const points=[];
  const re=/<trkpt\b([^>]*)>([\s\S]*?)<\/trkpt>/gi;
  let m;
  while((m=re.exec(scope))!==null){
    const lat=parseFloat(xmlAttr(m[1],"lat")),lon=parseFloat(xmlAttr(m[1],"lon"));
    if(!isFinite(lat)||!isFinite(lon)) continue;
    const ele=parseFloat(xmlTagText(m[2],"ele"));
    const timeMs=Date.parse(xmlTagText(m[2],"time")||"");
    const hrRaw=xmlTagText(m[2],"hr")||xmlTagText(m[2],"HeartRateBpm");
    const hr=parseFloat(hrRaw);
    points.push([lat,lon,isFinite(timeMs)?timeMs:(points.length?points[points.length-1][2]:0),
      isFinite(ele)?ele:null,isFinite(hr)&&hr>0?Math.round(hr):null]);
  }
  if(!points.length) throw new Error("GPX sin puntos de recorrido");
  const cal=parseFloat(xmlTagText(scope,"calories"));
  return stravaRunFromParsed({title,sport,points,
    caloriesKcal:isFinite(cal)&&cal>0?cal:null});
}
function parseTcx(text){
  const activity=String(text).match(/<Activity\b([^>]*)>/i);
  const sport=activity?(xmlAttr(activity[1],"Sport")||"running"):"running";
  const idText=xmlTagText(text,"Id");
  const title=xmlTagText(text,"Name")||"";
  const points=[]; let lapDuration=0,lapDistance=0,lapCalories=0,maxDist=0;
  const lapRe=/<Lap\b[^>]*>([\s\S]*?)(?=<Lap\b|<\/Activity>)/gi;
  let lm; const lapScope=[];
  while((lm=lapRe.exec(text))!==null) lapScope.push(lm[1]);
  (lapScope.length?lapScope:[String(text)]).forEach(lap=>{
    lapDuration+=parseFloat(xmlTagText(lap,"TotalTimeSeconds"))||0;
    lapDistance+=parseFloat(xmlTagText(lap,"DistanceMeters"))||0;
    lapCalories+=parseFloat(xmlTagText(lap,"Calories"))||0;
  });
  const re=/<Trackpoint>([\s\S]*?)<\/Trackpoint>/gi;
  let m;
  while((m=re.exec(text))!==null){
    const b=m[1];
    const lat=parseFloat(xmlTagText(b,"LatitudeDegrees"));
    const lon=parseFloat(xmlTagText(b,"LongitudeDegrees"));
    const timeMs=Date.parse(xmlTagText(b,"Time")||"");
    const alt=parseFloat(xmlTagText(b,"AltitudeMeters"));
    const dist=parseFloat(xmlTagText(b,"DistanceMeters"));
    if(isFinite(dist)) maxDist=Math.max(maxDist,dist);
    let hr=null;
    const hrBlock=b.match(/<HeartRateBpm[^>]*>([\s\S]*?)<\/HeartRateBpm>/i);
    if(hrBlock){ const v=parseFloat(xmlTagText(hrBlock[1],"Value")); if(isFinite(v)&&v>0) hr=Math.round(v); }
    if(isFinite(lat)&&isFinite(lon))
      points.push([lat,lon,isFinite(timeMs)?timeMs:(points.length?points[points.length-1][2]:0),
        isFinite(alt)?alt:null,hr]);
  }
  const startedAt=idText&&isFinite(Date.parse(idText))?new Date(idText).toISOString()
    :(points.length?new Date(points[0][2]).toISOString():null);
  if(!startedAt) throw new Error("TCX sin fecha de inicio");
  return stravaRunFromParsed({title,sport,points,startedAt,
    durationSec:lapDuration>0?lapDuration:null,
    distanceM:lapDistance>0?lapDistance:(maxDist>0?maxDist:null),
    caloriesKcal:lapCalories>0?lapCalories:null});
}
function parseStravaFile(text,filename){
  const t=String(text||"").trim();
  if(!t) throw new Error("Archivo vacío");
  if(/\.fit$/i.test(filename||"")||t.slice(0,1)==="\x0e"||t.includes(".FIT"))
    throw new Error("FIT no soportado: exporta la actividad como GPX o TCX");
  if(/<TrainingCenterDatabase|<Activity\b/i.test(t)) return parseTcx(t);
  if(/<gpx|<trkpt/i.test(t)) return parseGpx(t);
  throw new Error("Formato no reconocido: usa un GPX o TCX exportado de Strava");
}
/* Importar una carrera de Strava sin duplicar: misma importación repetida
   (externalId) se omite; si empareja con una existente, la enriquece con lo
   que le falte (recorrido, desnivel, FC, kcal) sin pisar datos mejores.
   Devuelve {action:'added'|'enriched'|'duplicate',run,enrichedFields} y
   muta el array runs recibido (la UI pasa S.runs). */
function importStravaRun(runs,parsed,makeId){
  if(!parsed) return {action:"duplicate",run:null,enrichedFields:[]};
  const sameImport=(runs||[]).find(r=>r.externalId&&r.externalId===parsed.externalId);
  if(sameImport) return {action:"duplicate",run:sameImport,enrichedFields:[]};
  const candidate={key:"strava-import",refId:null,kind:"run",origin:"strava",
    category:parsed.category||"running",date:parsed.date,
    startMs:parseSessionStartMs(parsed.startedAt,null),
    durationSec:parsed.durationSec||null,distanceM:parsed.distanceM||null,
    kcal:parsed.caloriesKcal||null,kcalSource:"strava",
    avgHeartRate:parsed.avgHeartRate||null,maxHeartRate:parsed.maxHeartRate||null};
  const internal=(runs||[]).map(unifiedAppRun);
  const {matches}=matchSessions(internal,[candidate]);
  if(matches.length){
    const run=(runs||[]).find(r=>r.id===matches[0].internal.refId);
    const enrichedFields=[];
    const fill=(field,value,label)=>{
      if((run[field]===null||run[field]===undefined||run[field]==="")&&
         value!==null&&value!==undefined&&value!==""){
        run[field]=value; enrichedFields.push(label);
      }
    };
    if((!run.points||run.points.length<2)&&parsed.points&&parsed.points.length>=2){
      run.points=parsed.points; enrichedFields.push("recorrido");
    }
    fill("elevationGainM",parsed.elevationGainM,"desnivel");
    fill("elevationLossM",parsed.elevationLossM,"desnivel");
    fill("avgHeartRate",parsed.avgHeartRate,"FC media");
    fill("maxHeartRate",parsed.maxHeartRate,"FC máxima");
    fill("caloriesKcal",parsed.caloriesKcal,"calorías");
    fill("externalId",parsed.externalId,"identificador Strava");
    if(!run.title&&parsed.title) run.title=parsed.title;
    return {action:enrichedFields.length?"enriched":"duplicate",run,
      enrichedFields:[...new Set(enrichedFields)]};
  }
  const run={id:makeId?makeId():"run-"+stableHash(parsed.externalId),
    title:parsed.title||"",startedAt:parsed.startedAt,date:parsed.date,
    weekday:null,durationSec:parsed.durationSec,distanceM:parsed.distanceM,
    paceSecPerKm:parsed.paceSecPerKm,points:parsed.points||[],manual:false,
    planId:null,targetKm:null,targetMin:null,source:"strava",
    externalId:parsed.externalId,elevationGainM:parsed.elevationGainM,
    elevationLossM:parsed.elevationLossM,avgHeartRate:parsed.avgHeartRate,
    maxHeartRate:parsed.maxHeartRate,caloriesKcal:parsed.caloriesKcal};
  runs.unshift(run);
  return {action:"added",run,enrichedFields:[]};
}
/* ENERGY-PURE-END */


const RUN_WEEKDAYS=["lunes","martes","miércoles","jueves","viernes","sábado","domingo"];
const RUN_DRAFT_KEY="bjornfit-run-draft-v1";
let runRec=null, runDetailId=null, runWakeLock=null;
const tileCache=new Map();
const todayWeekdayMon1=()=>runWeekdayMon1(todayStr());
function normalizeRunningState(){ /* migración suave de estados/copias antiguos */
  if(!Array.isArray(S.runPlans)) S.runPlans=[];
  if(!Array.isArray(S.runs)) S.runs=[];
  S.runPlans=S.runPlans.filter(p=>p&&p.weekday>=1&&p.weekday<=7);
  S.runs=S.runs.filter(r=>r&&r.startedAt);
  /* v0.6.2: campos nuevos con defaults (copias antiguas restauran igual) */
  S.runs.forEach(r=>{
    if(!Array.isArray(r.points)) r.points=[];
    r.points=r.points.filter(pt=>Array.isArray(pt)&&isFinite(pt[0])&&isFinite(pt[1]))
      .map(pt=>[pt[0],pt[1],pt[2]||0,isFinite(pt[3])?pt[3]:null,
                isFinite(pt[4])&&pt[4]>0?pt[4]:null]);
    if(!r.source) r.source=r.manual?"manual":"app";
    if(r.manual===undefined) r.manual=r.source==="manual";
    if(!("externalId" in r)) r.externalId=null;
    if(!("title" in r)) r.title="";
    const elev=elevationGainLoss(r.points);
    if(r.elevationGainM===undefined||r.elevationGainM===null)
      r.elevationGainM=elev?elev.gainM:null;
    if(r.elevationLossM===undefined||r.elevationLossM===null)
      r.elevationLossM=elev?elev.lossM:null;
    const hr=heartRateFromPoints(r.points);
    if(!r.avgHeartRate) r.avgHeartRate=hr.avgHeartRate;
    if(!r.maxHeartRate) r.maxHeartRate=hr.maxHeartRate;
    if(!("caloriesKcal" in r)) r.caloriesKcal=null;
    if(!r.date) r.date=String(r.startedAt).slice(0,10);
    if(!r.weekday) r.weekday=runWeekdayMon1(r.date);
  });
  if(!Array.isArray(S.sessions)) S.sessions=[];
  S.sessions.forEach(sess=>{
    if(!("startedAt" in sess)) sess.startedAt=null;
    if(!("durationSec" in sess)) sess.durationSec=null;
    if(!("avgHeartRate" in sess)) sess.avgHeartRate=null;
    if(!("maxHeartRate" in sess)) sess.maxHeartRate=null;
    if(!("caloriesKcal" in sess)) sess.caloriesKcal=null;
  });
}
function planTargetLabel(p){
  const parts=[];
  if(p&&p.targetKm) parts.push(fmt(p.targetKm,p.targetKm%1?1:0)+" km");
  if(p&&p.targetMin) parts.push(fmt(p.targetMin)+" min");
  return parts.length?"Objetivo: "+parts.join(" · "):"Sin objetivo fijado";
}
function runPlanDoneThisWeek(plan){
  const t=weeklyRunTotals([],todayStr());
  return S.runs.some(r=>r.planId===plan.id&&(r.date||"")>=t.weekStart&&(r.date||"")<=t.weekEnd);
}
function gymNameForWeekday(weekdayMon1){
  if(!S.workoutDays.length) return "sin día de gym";
  return S.workoutDays[(weekdayMon1-1)%S.workoutDays.length].name;
}
function runPlanRow(p){
  const done=runPlanDoneThisWeek(p);
  return `<div class="run-plan ${done?"done":""}">
    <div class="grow"><span class="strike">🏃 Running</span> <span class="small-text">${esc(planTargetLabel(p))}</span>
    ${done?'<span class="chip">✓ hecha esta semana</span>':""}</div>
    <div class="row" style="flex-wrap:wrap;gap:6px">
      <button class="small" onclick="showRunIntro('${p.id}')">▶ Iniciar</button>
      <button class="secondary small" onclick="showRunPlanForm('${p.id}')">Editar</button>
      <button class="secondary small" onclick="delRunPlan('${p.id}')">Borrar</button>
    </div></div>`;
}
function viewRunningSection(){
  const ws=runWeekStartStr(todayStr()), totals=weeklyRunTotals(S.runs,todayStr());
  let h=`<div class="card"><div class="row"><div class="grow"><h3>🏃 Running</h3>
    <p class="sub" style="margin:0">Esta semana: <b>${formatKm(totals.distanceM)}</b> · ${totals.count} ${totals.count===1?"carrera":"carreras"}</p></div></div>
    <div class="row" style="flex-wrap:wrap;margin-top:10px">
      <button class="small" onclick="showRunIntro('')">▶ Salir a correr ahora</button>
      <button class="secondary small" onclick="showRunPlanForm('')">Añadir sesión de running</button>
      <button class="secondary small" onclick="showManualRunForm('')">Registro manual</button>
      <label class="secondary" style="margin:0;background:var(--card2);border:1px solid var(--border);border-radius:10px;padding:7px 11px;color:var(--text);font-weight:600;cursor:pointer;font-size:14px">
        🟠 Importar desde Strava<input type="file" accept=".gpx,.tcx,application/gpx+xml,text/xml,application/xml" hidden onchange="importStravaFile(this)"></label>
    </div>
    <p class="small-text">En Strava web: actividad → … → Exportar GPX/TCX (FIT no se acepta). Si ya existe, se enriquece sin duplicar.</p>
    <p class="small-text">📱 En iPhone mantén Björn Fit abierta en pantalla durante la grabación: si bloqueas el móvil o cambias de app, iOS puede pausar el GPS (limitación de las PWA).</p>
    <h3 style="margin-top:14px">Tu semana: gym + running</h3>`;
  for(let i=0;i<7;i++){
    const date=runAddDaysStr(ws,i), weekday=i+1, plans=S.runPlans.filter(p=>p.weekday===weekday);
    h+=`<div class="week-day ${date===todayStr()?"today":""}">
      <div class="row"><b style="text-transform:capitalize">${RUN_WEEKDAYS[i]}</b>
      <span class="small-text">${date.slice(8,10)}/${date.slice(5,7)}${date===todayStr()?" · hoy":""}</span>
      <span class="grow"></span><span class="small-text">🏋️ ${esc(gymNameForWeekday(weekday))}</span></div>
      ${plans.map(runPlanRow).join("")}</div>`;
  }
  return h+"</div>";
}
function runTodayCard(){
  if(runRec) return `<div class="card"><h3><span class="rec-dot"></span>${runRec.paused?"Carrera en pausa":"Grabando carrera"} 🏃</h3>
    <p class="sub">${formatKm(runRec.distanceM)} · ${formatDuration(runElapsedSec())}</p>
    <button onclick="tab='entreno';render()">Ver grabación</button></div>`;
  const plans=S.runPlans.filter(p=>p.weekday===todayWeekdayMon1());
  const runsToday=S.runs.filter(r=>r.date===todayStr());
  let h=`<h2>Running de hoy</h2><div class="card">`;
  if(plans.length) h+=plans.map(runPlanRow).join("");
  else h+=`<p class="sub" style="margin:0">Sin running planificado para hoy.</p>`;
  if(runsToday.length) h+=`<p class="small-text">✓ Hoy ya llevas ${formatKm(runsToday.reduce((a,r)=>a+(r.distanceM||0),0))} en ${runsToday.length} ${runsToday.length===1?"carrera":"carreras"}.</p>`;
  h+=`<div class="row" style="flex-wrap:wrap;margin-top:10px">
    <button class="small" onclick="showRunIntro('')">▶ Salir a correr</button>
    <button class="secondary small" onclick="showRunPlanForm('')">Añadir sesión de running</button></div></div>`;
  return h;
}
function showRunPlanForm(id){
  const p=id?S.runPlans.find(x=>x.id===id):null;
  const weekday=p?p.weekday:todayWeekdayMon1();
  openSheet(`<h2>${p?"Editar":"Añadir"} sesión de running</h2>
    <p class="sub">Se repite cada semana el día elegido, junto a tu entreno de gym.</p>
    <label>Día de la semana</label>
    <select id="rp-weekday">${RUN_WEEKDAYS.map((d,i)=>`<option value="${i+1}" ${weekday===i+1?"selected":""} style="text-transform:capitalize">${d}</option>`).join("")}</select>
    <div class="grid2">
      <div><label>Objetivo distancia (km, opcional)</label><input id="rp-km" type="number" inputmode="decimal" min="0" max="500" step="0.5" value="${p&&p.targetKm?p.targetKm:""}" placeholder="Ej.: 5"></div>
      <div><label>Objetivo tiempo (min, opcional)</label><input id="rp-min" type="number" inputmode="numeric" min="0" max="1440" step="1" value="${p&&p.targetMin?p.targetMin:""}" placeholder="Ej.: 30"></div>
    </div>
    <button style="width:100%;margin-top:16px" onclick="saveRunPlan('${p?p.id:""}')">${p?"Guardar cambios":"Añadir al plan"}</button>
    <button class="secondary" style="width:100%;margin-top:10px" onclick="closeSheet()">Cancelar</button>`);
}
function saveRunPlan(id){
  const weekday=parseInt($("#rp-weekday").value)||todayWeekdayMon1();
  const km=parseFloat(($("#rp-km").value||"").replace(",","."));
  const min=parseFloat(($("#rp-min").value||"").replace(",","."));
  const data={weekday,targetKm:isFinite(km)&&km>0?Math.min(500,km):null,
              targetMin:isFinite(min)&&min>0?Math.min(1440,Math.round(min)):null};
  if(id){ const p=S.runPlans.find(x=>x.id===id); if(p) Object.assign(p,data); }
  else S.runPlans.push({id:uid(),...data});
  save(); closeSheet(); render(); toast("Sesión de running guardada 🏃");
}
function delRunPlan(id){
  if(confirm("¿Borrar esta sesión de running planificada?")){
    S.runPlans=S.runPlans.filter(p=>p.id!==id); save(); render();
  }
}
/* --- Grabación --- */
function showRunIntro(planId){
  const p=planId?S.runPlans.find(x=>x.id===planId):null;
  openSheet(`<h2>🏃 Grabar carrera con GPS</h2>
    ${p?`<p class="sub">${esc(planTargetLabel(p))} · ${RUN_WEEKDAYS[p.weekday-1]}</p>`:""}
    <ul>
      <li>Al empezar, el iPhone te pedirá permiso de ubicación: elige <b>Permitir</b>.</li>
      <li>Verás el mapa con tu recorrido, distancia, tiempo y ritmo en directo.</li>
      <li>El recorrido se guarda <b>solo en este móvil</b>; solo se descargan las teselas del mapa de OpenStreetMap.</li>
    </ul>
    <div class="warn">📱 <b>Importante en iPhone:</b> mantén Björn Fit <b>abierta en pantalla</b> durante toda la grabación. Si bloqueas el móvil o cambias de app, iOS puede pausar el GPS y el recorrido quedará incompleto (limitación de las PWA en iOS). La app intentará mantener la pantalla encendida mientras grabas.</div>
    <button style="width:100%" onclick="startRunRecording('${p?p.id:""}')">▶ Empezar grabación</button>
    <button class="secondary" style="width:100%;margin-top:10px" onclick="showManualRunForm('${p?p.id:""}')">Registrar manualmente (sin GPS)</button>
    <button class="secondary" style="width:100%;margin-top:10px" onclick="closeSheet()">Cancelar</button>`);
}
function runElapsedSec(now=Date.now()){
  if(!runRec) return 0;
  const end=runRec.paused?runRec.pauseStartedAt:now;
  return Math.max(0,(end-runRec.startEpoch-runRec.pausedTotalMs)/1000);
}
function startRunRecording(planId){
  if(runRec){ toast("Ya hay una grabación en curso"); return; }
  if(!navigator.geolocation){ showRunGpsUnavailable(planId,"Este navegador no ofrece geolocalización, así que no se puede grabar con GPS."); return; }
  const p=planId?S.runPlans.find(x=>x.id===planId):null;
  const now=Date.now();
  runRec={id:uid(),startedAt:new Date(now).toISOString(),startEpoch:now,date:todayStr(),
    weekday:todayWeekdayMon1(),planId:p?p.id:null,
    targetKm:p?p.targetKm:null,targetMin:p?p.targetMin:null,
    points:[],distanceM:0,paused:false,pauseStartedAt:null,pausedTotalMs:0,needAnchor:false,
    watchId:null,timerId:null,accuracy:null,gpsSpeed:null,lastFixAt:null,
    statusMsg:"Buscando señal GPS… sal al exterior y espera unos segundos.",wasHidden:false,lastDraftSave:0};
  closeSheet(); tab="entreno"; render();
  startRunWatch(); startRunTimer(); requestRunWakeLock(); saveRunDraft(true);
}
function startRunWatch(){
  if(!runRec||runRec.watchId!==null||!navigator.geolocation) return;
  runRec.watchId=navigator.geolocation.watchPosition(onRunPosition,onRunGpsError,
    {enableHighAccuracy:true,maximumAge:0,timeout:20000});
}
function stopRunWatch(){
  if(runRec&&runRec.watchId!==null&&navigator.geolocation) navigator.geolocation.clearWatch(runRec.watchId);
  if(runRec) runRec.watchId=null;
}
function startRunTimer(){
  if(!runRec||runRec.timerId!==null) return;
  runRec.timerId=setInterval(()=>{ updateRunHud(); saveRunDraft(false); },500);
}
function stopRunTimer(){ if(runRec&&runRec.timerId!==null) clearInterval(runRec.timerId); if(runRec) runRec.timerId=null; }
async function requestRunWakeLock(){
  try{ if(navigator.wakeLock&&!runWakeLock) runWakeLock=await navigator.wakeLock.request("screen"); }catch(e){}
}
function releaseRunWakeLock(){
  try{ if(runWakeLock) runWakeLock.release(); }catch(e){}
  runWakeLock=null;
}
function onRunPosition(pos){
  if(!runRec||runRec.paused) return;
  const cand={lat:pos.coords.latitude,lon:pos.coords.longitude,
    t:pos.timestamp||Date.now(),accuracy:pos.coords.accuracy,
    /* altitud si iOS la entrega (no siempre en PWA): null si no viene */
    alt:isFinite(pos.coords.altitude)?Math.round(pos.coords.altitude*10)/10:null};
  runRec.accuracy=isFinite(cand.accuracy)?cand.accuracy:null;
  runRec.gpsSpeed=isFinite(pos.coords.speed)?pos.coords.speed:null;
  const prev=runRec.points[runRec.points.length-1]||null;
  const verdict=acceptRunPoint(prev,cand,{isFirst:runRec.points.length===0,needAnchor:runRec.needAnchor});
  if(verdict.accept){
    runRec.points.push([cand.lat,cand.lon,cand.t,cand.alt,null]);
    runRec.distanceM+=verdict.distM;
    runRec.needAnchor=false; runRec.lastFixAt=Date.now();
    runRec.statusMsg="GPS activo"+(runRec.accuracy!==null?" · precisión ±"+fmt(runRec.accuracy)+" m":"");
    saveRunDraft(false); drawRunMap();
  }else if(verdict.reason==="accuracy"){
    runRec.statusMsg="Señal GPS débil (precisión ±"+fmt(cand.accuracy)+" m): esperando mejor señal, sal a cielo abierto…";
  }else if(runRec.points.length){
    runRec.statusMsg="GPS activo"+(runRec.accuracy!==null?" · precisión ±"+fmt(runRec.accuracy)+" m":"");
  }
  updateRunHud();
}
function onRunGpsError(err){
  if(!runRec) return;
  if(err&&err.code===1){ /* permiso denegado */
    const planId=runRec.planId, hadPoints=runRec.points.length>0;
    stopRunWatch();
    if(!hadPoints){
      stopRunTimer(); releaseRunWakeLock(); runRec=null; clearRunDraft(); render();
      showRunGpsUnavailable(planId,"Has denegado el permiso de ubicación (o está desactivado), así que no se puede grabar el recorrido. Puedes activarlo en Ajustes → Privacidad y seguridad → Localización (y para Safari/Björn Fit, «Al usar la app»), o registrar la carrera manualmente.");
      return;
    }
    runRec.statusMsg="⚠️ Permiso de ubicación denegado: ya no llegan puntos GPS. Puedes finalizar y guardar lo grabado, o descartar y registrar manualmente.";
  }else if(err&&err.code===2){
    runRec.statusMsg="Sin señal GPS de momento… sal al exterior, lejos de edificios altos. Sigo intentándolo.";
  }else{
    runRec.statusMsg="El GPS tarda en responder… sigo intentándolo. Si no llega señal, registra la carrera manualmente.";
  }
  updateRunHud();
}
function showRunGpsUnavailable(planId,msg){
  openSheet(`<h2>📍 GPS no disponible</h2><div class="warn">${esc(msg)}</div>
    <button style="width:100%" onclick="showManualRunForm('${planId||""}')">Registrar carrera manualmente</button>
    <button class="secondary" style="width:100%;margin-top:10px" onclick="closeSheet()">Cerrar</button>`);
}
function viewRunRecording(){
  const r=runRec;
  return `<h1><span class="rec-dot"></span>${r.paused?"Carrera en pausa":"Grabando carrera"} 🏃</h1>
  <p class="sub" id="run-status">${esc(r.statusMsg||"")}</p>
  <div class="warn">📱 Mantén Björn Fit <b>abierta en pantalla</b> en el iPhone durante la grabación: si bloqueas el móvil o cambias de app, iOS puede pausar el GPS.</div>
  <div class="map-wrap"><canvas id="run-map" class="run-map" aria-label="Mapa del recorrido en directo"></canvas>
    <div class="map-attr">© <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">OpenStreetMap contributors</a></div></div>
  <div class="run-stats">
    <div class="run-stat"><div class="small-text">Distancia</div><div class="val" id="run-dist">${formatKm(r.distanceM)}</div></div>
    <div class="run-stat"><div class="small-text">Tiempo</div><div class="val" id="run-time">${formatDuration(runElapsedSec())}</div></div>
    <div class="run-stat"><div class="small-text">Ritmo medio</div><div class="val" id="run-pace-avg">${formatPace(paceSecPerKm(r.distanceM,runElapsedSec()))}</div></div>
    <div class="run-stat"><div class="small-text">Ritmo actual aprox.</div><div class="val" id="run-pace-now">—</div></div>
  </div>
  ${r.targetKm?`<div class="card"><div class="row"><div class="grow"><b>Objetivo ${fmt(r.targetKm,r.targetKm%1?1:0)} km</b></div>
    <span class="small-text" id="run-goal-text"></span></div>
    <div class="progress"><div id="run-goal-bar" style="width:0%"></div></div></div>`:""}
  ${r.targetMin?`<p class="small-text">Objetivo de tiempo: ${fmt(r.targetMin)} min.</p>`:""}
  <p class="small-text" id="run-acc">${r.accuracy!==null?"Precisión GPS ±"+fmt(r.accuracy)+" m · ":""}${r.points.length} puntos registrados</p>
  <div class="row" style="flex-wrap:wrap">
    ${r.paused?`<button onclick="resumeRun()">▶ Reanudar</button>`:`<button class="secondary" onclick="pauseRun()">⏸ Pausar</button>`}
    <button onclick="finishRun()">⏹ Finalizar y guardar</button>
  </div>
  <button class="danger" style="width:100%;margin-top:12px" onclick="discardRun()">Descartar grabación</button>
  <button class="secondary" style="width:100%;margin-top:10px" onclick="discardRunToManual()">Sin GPS: registrar manualmente en su lugar</button>`;
}
function updateRunHud(){
  if(!runRec) return;
  const elapsed=runElapsedSec(), r=runRec;
  const set=(id,txt)=>{ const el=document.getElementById(id); if(el) el.textContent=txt; };
  set("run-dist",formatKm(r.distanceM));
  set("run-time",formatDuration(elapsed));
  set("run-pace-avg",formatPace(paceSecPerKm(r.distanceM,elapsed)));
  let nowPace=r.paused?null:currentPaceSecPerKm(r.points,Date.now());
  if(!nowPace&&!r.paused&&r.gpsSpeed!==null&&r.gpsSpeed>=0.5) nowPace=1000/r.gpsSpeed;
  set("run-pace-now",formatPace(nowPace));
  let status=r.statusMsg||"";
  if(!r.points.length&&!r.paused&&elapsed>30&&!/denegado/.test(status))
    status="Sin señal GPS todavía… sal al exterior y espera; si no llega, puedes registrar la carrera manualmente.";
  if(r.wasHidden) status="⚠️ La app estuvo en segundo plano: en iPhone el GPS puede haberse pausado; revisa el recorrido al terminar. "+status;
  set("run-status",status);
  set("run-acc",(r.accuracy!==null?"Precisión GPS ±"+fmt(r.accuracy)+" m · ":"")+r.points.length+" puntos registrados");
  if(r.targetKm){
    const pct=Math.min(100,r.distanceM/(r.targetKm*1000)*100);
    const bar=document.getElementById("run-goal-bar"); if(bar) bar.style.width=pct+"%";
    set("run-goal-text",formatKm(r.distanceM)+" de "+fmt(r.targetKm,r.targetKm%1?1:0)+" km ("+fmt(pct)+" %)");
  }
}
function pauseRun(){
  if(!runRec||runRec.paused) return;
  runRec.paused=true; runRec.pauseStartedAt=Date.now(); runRec.statusMsg="En pausa. El tiempo y la distancia están detenidos.";
  stopRunWatch(); releaseRunWakeLock(); saveRunDraft(true); render();
}
function resumeRun(){
  if(!runRec||!runRec.paused) return;
  runRec.pausedTotalMs+=Date.now()-runRec.pauseStartedAt;
  runRec.paused=false; runRec.pauseStartedAt=null; runRec.needAnchor=true;
  runRec.statusMsg="Buscando señal GPS…";
  render(); startRunWatch(); requestRunWakeLock(); saveRunDraft(true);
}
function finishRun(){
  if(!runRec) return;
  const durationSec=Math.round(runElapsedSec());
  if(runRec.distanceM<10&&!confirm("El recorrido grabado es muy corto o no tiene señal GPS ("+formatKm(runRec.distanceM)+"). ¿Guardar igualmente como carrera sin recorrido útil? Pulsa Cancelar para seguir grabando."))
    return;
  const elev=elevationGainLoss(runRec.points);
  const run={id:runRec.id,title:"",startedAt:runRec.startedAt,date:runRec.date,weekday:runRec.weekday,
    durationSec,distanceM:Math.round(runRec.distanceM),
    paceSecPerKm:paceSecPerKm(runRec.distanceM,durationSec),
    points:runRec.points.slice(),manual:false,source:"app",externalId:null,
    elevationGainM:elev?elev.gainM:null,elevationLossM:elev?elev.lossM:null,
    avgHeartRate:null,maxHeartRate:null,caloriesKcal:null,
    planId:runRec.planId,targetKm:runRec.targetKm,targetMin:runRec.targetMin};
  stopRunWatch(); stopRunTimer(); releaseRunWakeLock(); runRec=null; clearRunDraft();
  S.runs.unshift(run); save(); tab="progreso"; render();
  toast("Carrera guardada 🏃 "+formatKm(run.distanceM));
  showRunDetail(run.id);
}
function discardRun(){
  if(runRec&&confirm("¿Descartar la grabación en curso? Se perderá el recorrido.")){
    stopRunWatch(); stopRunTimer(); releaseRunWakeLock(); runRec=null; clearRunDraft(); render();
  }
}
function discardRunToManual(){
  if(!runRec) return;
  const planId=runRec.planId;
  if(confirm("¿Descartar la grabación GPS y registrar la carrera manualmente?")){
    stopRunWatch(); stopRunTimer(); releaseRunWakeLock(); runRec=null; clearRunDraft(); render();
    showManualRunForm(planId||"");
  }
}
/* Borrador local: si iOS cierra la app a mitad de carrera, se recupera en pausa. */
function saveRunDraft(force){
  if(!runRec) return;
  const now=Date.now();
  if(!force&&now-runRec.lastDraftSave<5000) return;
  runRec.lastDraftSave=now;
  try{ localStorage.setItem(RUN_DRAFT_KEY,JSON.stringify({
    id:runRec.id,startedAt:runRec.startedAt,date:runRec.date,weekday:runRec.weekday,
    planId:runRec.planId,targetKm:runRec.targetKm,targetMin:runRec.targetMin,
    points:runRec.points,distanceM:runRec.distanceM,elapsedMs:runElapsedSec()*1000,savedAt:now}));
  }catch(e){}
}
function clearRunDraft(){ try{ localStorage.removeItem(RUN_DRAFT_KEY); }catch(e){} }
function loadRunDraft(){
  try{
    const d=JSON.parse(localStorage.getItem(RUN_DRAFT_KEY)||"null");
    if(!d||!Array.isArray(d.points)||!d.startedAt) return false;
    const now=Date.now();
    runRec={id:d.id||uid(),startedAt:d.startedAt,startEpoch:now-(d.elapsedMs||0),
      date:d.date||todayStr(),weekday:d.weekday||todayWeekdayMon1(),planId:d.planId||null,
      targetKm:d.targetKm||null,targetMin:d.targetMin||null,points:d.points,
      distanceM:d.distanceM||routeDistanceM(d.points),paused:true,pauseStartedAt:now,
      pausedTotalMs:0,needAnchor:true,watchId:null,timerId:null,accuracy:null,gpsSpeed:null,
      lastFixAt:null,statusMsg:"Grabación recuperada en pausa (la app se cerró durante la carrera). Reanuda o finaliza y guarda.",
      wasHidden:false,lastDraftSave:0};
    startRunTimer();
    return true;
  }catch(e){ return false; }
}
document.addEventListener("visibilitychange",()=>{
  if(!runRec) return;
  if(document.hidden){ if(!runRec.paused) runRec.wasHidden=true; saveRunDraft(true); }
  else{ if(!runRec.paused) requestRunWakeLock(); updateRunHud(); drawRunMap(); }
});
/* --- Registro manual --- */
function showManualRunForm(planId){
  const p=planId?S.runPlans.find(x=>x.id===planId):null;
  let date=todayStr();
  if(p) date=runAddDaysStr(todayStr(),(p.weekday-todayWeekdayMon1()+7)%7);
  openSheet(`<h2>✍️ Registrar carrera manualmente</h2>
    <p class="sub">Para cuando no hubo GPS o prefieres apuntarla tú.${p?" "+esc(planTargetLabel(p))+".":""}</p>
    <label>Fecha</label><input id="mr-date" type="date" value="${date}">
    <label>Distancia (km)</label><input id="mr-km" type="number" inputmode="decimal" min="0" max="500" step="0.01" placeholder="Ej.: 5,2">
    <label>Tiempo</label>
    <div class="grid2" style="grid-template-columns:1fr 1fr 1fr">
      <div><label style="margin-top:0">Horas</label><input id="mr-h" type="number" inputmode="numeric" min="0" max="48" value="0"></div>
      <div><label style="margin-top:0">Minutos</label><input id="mr-m" type="number" inputmode="numeric" min="0" max="59" placeholder="30"></div>
      <div><label style="margin-top:0">Segundos</label><input id="mr-s" type="number" inputmode="numeric" min="0" max="59" value="0"></div>
    </div>
    <button style="width:100%;margin-top:16px" onclick="saveManualRun('${p?p.id:""}')">Guardar carrera</button>
    <button class="secondary" style="width:100%;margin-top:10px" onclick="closeSheet()">Cancelar</button>`);
}
function saveManualRun(planId){
  const date=$("#mr-date").value||todayStr();
  const km=parseFloat(($("#mr-km").value||"").replace(",","."));
  const durationSec=(parseInt($("#mr-h").value)||0)*3600+(parseInt($("#mr-m").value)||0)*60+(parseInt($("#mr-s").value)||0);
  if(!isFinite(km)||km<=0||km>500){ toast("Introduce una distancia válida en km"); return; }
  if(durationSec<=0){ toast("Introduce el tiempo de la carrera"); return; }
  const p=planId?S.runPlans.find(x=>x.id===planId):null;
  const distanceM=Math.round(km*1000);
  S.runs.unshift({id:uid(),title:"",startedAt:new Date(date+"T12:00:00").toISOString(),date,
    weekday:runWeekdayMon1(date),durationSec,distanceM,
    paceSecPerKm:paceSecPerKm(distanceM,durationSec),points:[],manual:true,
    source:"manual",externalId:null,elevationGainM:null,elevationLossM:null,
    avgHeartRate:null,maxHeartRate:null,caloriesKcal:null,
    planId:p?p.id:null,targetKm:p?p.targetKm:null,targetMin:p?p.targetMin:null});
  save(); closeSheet(); tab="progreso"; render(); toast("Carrera registrada 🏃 "+formatKm(distanceM));
}
/* --- Progreso: historial y detalle --- */
/* v0.6.2: importar desde Strava por archivo GPX/TCX (sin credenciales).
   La API automática de Strava requiere registrar una app de desarrollador
   en Strava (pendiente de Ivan); por archivo funciona ya y sin cuentas. */
function stravaImportHtml(inputId){
  return `<div class="card"><h3>🟠 Importar desde Strava</h3>
    <p class="small-text">Sin conectar cuentas: en <b>Strava web</b> abre la actividad → <b>…</b> → <b>Exportar GPX</b> (o TCX) y elige aquí ese archivo. Trae recorrido, altitud, FC y calorías si vienen en el archivo, y si la carrera ya existe en la app no se duplica: se enriquece con lo que le falte. Los archivos <b>FIT no se aceptan</b>: exporta GPX/TCX. La sincronización automática por API requiere registrar una app de desarrollador en Strava, pendiente de Ivan.</p>
    <label style="margin:0;display:inline-block;background:var(--accent);border-radius:12px;padding:11px 16px;color:#fff;font-weight:600;cursor:pointer">
      Importar GPX/TCX de Strava<input id="${inputId}" type="file" accept=".gpx,.tcx,application/gpx+xml,text/xml,application/xml" hidden onchange="importStravaFile(this)"></label>
  </div>`;
}
function importStravaFile(input){
  const file=input.files&&input.files[0]; if(!file) return;
  file.text().then(t=>{
    try{
      const parsed=parseStravaFile(t,file.name);
      if(!parsed) throw new Error("sin datos");
      const res=importStravaRun(S.runs,parsed,uid);
      normalizeRunningState();
      save(); render();
      if(res.action==="added")
        toast("Carrera de Strava importada 🏃 "+formatKm(res.run.distanceM));
      else if(res.action==="enriched")
        toast("Ya existía: enriquecida con "+res.enrichedFields.join(", ")+" (sin duplicar)");
      else
        toast("Esa actividad ya estaba importada: omitida sin duplicar");
      if(res.run) showRunDetail(res.run.id);
    }catch(e){
      toast(/FIT/.test(e.message)?"FIT no soportado: en Strava web exporta la actividad como GPX o TCX"
        :"Ese archivo no parece un GPX/TCX de Strava");
    }
    input.value="";
  });
}
function viewRunProgress(){
  const t=weeklyRunTotals(S.runs,todayStr());
  const runs=[...S.runs].sort((a,b)=>String(b.startedAt).localeCompare(String(a.startedAt)));
  let h=`<h2>🏃 Running</h2>
  <div class="card"><div class="row"><div class="grow"><div class="small-text">Km esta semana (lunes a domingo)</div>
    <div class="big">${formatKm(t.distanceM)}</div>
    <div class="small-text">${t.count} ${t.count===1?"carrera":"carreras"} · ${formatDuration(t.durationSec)} en total${t.paceSecPerKm?" · ritmo medio "+formatPace(t.paceSecPerKm):""}</div></div></div>
    <div class="row" style="flex-wrap:wrap;margin-top:10px">
      <button class="secondary small" onclick="showRunIntro('')">▶ Salir a correr</button>
      <button class="secondary small" onclick="showManualRunForm('')">Registro manual</button></div></div>
  <h2>Historial de carreras</h2>`;
  if(!runs.length) return h+'<div class="card">Aún no hay carreras. Planifica una en Entreno o sal a correr ahora.</div>';
  h+=runs.slice(0,50).map(r=>`<div class="card" style="padding:10px 14px;cursor:pointer" onclick="showRunDetail('${r.id}')"><div class="row">
    <div class="grow"><h3>${r.title?esc(r.title)+" · ":""}${formatKm(r.distanceM)} <span class="small-text">· ${formatDuration(r.durationSec)} · ${formatPace(r.paceSecPerKm)}</span></h3>
    <div class="small-text" style="text-transform:capitalize">${dayLabel(r.date||String(r.startedAt).slice(0,10))} · ${r.source==="strava"?"🟠 Strava":r.manual?"✍️ manual":"📍 GPS"}${r.targetKm?" · objetivo "+fmt(r.targetKm,r.targetKm%1?1:0)+" km":""}</div></div>
    <button class="secondary small" onclick="event.stopPropagation();showRunDetail('${r.id}')">Ver</button>
    <button class="secondary small" onclick="event.stopPropagation();delRun('${r.id}')">Borrar</button></div></div>`).join("");
  if(runs.length>50) h+=`<p class="small-text">Mostrando las 50 carreras más recientes de ${runs.length}.</p>`;
  return h;
}
/* v0.6.2: origen de una carrera para mostrar */
function runSourceLabel(r){
  if(r.source==="strava") return "Strava (archivo importado)";
  if(r.source==="manual"||r.manual) return "manual";
  return "app (GPS)";
}
/* Sesión de Salud emparejada con esta carrera (para FC/kcal del detalle) */
function matchedHealthForRun(r){
  normalizeHealthState();
  const external=S.health.workouts.filter(w=>!isBjornFitHealthId(w.id))
    .map(unifiedHealthWorkout);
  const {matches}=matchSessions([unifiedAppRun(r)],external);
  return matches.length?matches[0].external:null;
}
function showRunDetail(id){
  const r=S.runs.find(x=>x.id===id); if(!r) return;
  runDetailId=id;
  const when=new Date(r.startedAt).toLocaleString("es-ES",{weekday:"long",day:"numeric",month:"numeric",year:"numeric",hour:"2-digit",minute:"2-digit"});
  const points=r.points||[];
  const move=movingTimeAndPauses(points,r.durationSec);
  const splits=kmSplits(points);
  const elev=(r.elevationGainM!==null&&r.elevationGainM!==undefined)
    ?{gainM:r.elevationGainM,lossM:r.elevationLossM||0}:elevationGainLoss(points);
  const health=matchedHealthForRun(r);
  const avgHr=r.avgHeartRate||(health&&health.avgHeartRate)||null;
  const maxHr=r.maxHeartRate||(health&&health.maxHeartRate)||null;
  let kcal=null,kcalNote="";
  if(health&&health.kcal>0){ kcal=health.kcal; kcalNote=" (Salud/reloj)"; }
  else if(r.caloriesKcal>0){ kcal=r.caloriesKcal; kcalNote=r.source==="strava"?" (Strava)":""; }
  else{ kcal=estimateSessionKcal("running",S.profile.weight,r.durationSec,r.distanceM);
        kcalNote=" (estimación)"; }
  const speed=avgSpeedKmh(r.distanceM,move.movingSec||r.durationSec);
  const stat=(label,val)=>`<div class="run-stat"><div class="small-text">${label}</div><div class="val">${val}</div></div>`;
  openSheet(`<h2>🏃 ${r.title?esc(r.title):"Carrera de "+formatKm(r.distanceM)}</h2>
    <p class="sub" style="text-transform:capitalize">${esc(when)} · origen: ${esc(runSourceLabel(r))}</p>
    ${points.length?`<div class="map-wrap"><canvas id="run-detail-map" class="run-map" aria-label="Mapa del recorrido de la carrera"></canvas>
      <div class="map-attr">© <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">OpenStreetMap contributors</a></div></div>`
      :'<div class="info">Sin recorrido GPS'+(r.manual?" (registro manual)":"")+'.</div>'}
    <div class="run-stats">
      ${stat("Distancia",formatKm(r.distanceM))}
      ${stat("Tiempo total",formatDuration(r.durationSec))}
      ${stat("Tiempo en movimiento",formatDuration(move.movingSec))}
      ${stat("Velocidad media",speed?fmt(speed,1)+" km/h":"—")}
      ${stat("Ritmo medio",formatPace(paceSecPerKm(r.distanceM,move.movingSec||r.durationSec)))}
      ${stat("Calorías",fmt(kcal)+" kcal")}
    </div>
    <div class="row" style="justify-content:space-between;margin:4px 0"><span>Desnivel</span>
      <b>${elev?"+"+fmt(elev.gainM)+" m / −"+fmt(elev.lossM)+" m":"sin datos de altitud"}</b></div>
    ${!elev&&r.source==="app"?'<p class="small-text">iOS no siempre entrega la altitud al GPS de una PWA; si la da, el desnivel aparecerá aquí.</p>':""}
    <div class="row" style="justify-content:space-between;margin:4px 0"><span>Frecuencia cardíaca</span>
      <b>${avgHr||maxHr?(avgHr?"media "+fmt(avgHr)+" ppm":"")+(avgHr&&maxHr?" · ":"")+(maxHr?"máxima "+fmt(maxHr)+" ppm":""):"sin datos"}</b></div>
    <div class="row" style="justify-content:space-between;margin:4px 0"><span>Pausas estimadas</span>
      <b>${move.pauseCount?move.pauseCount+" ("+formatDuration(move.pauseSec)+" en total)":"ninguna"}</b></div>
    <div class="row" style="justify-content:space-between;margin:4px 0"><span>Calorías</span>
      <b>${fmt(kcal)} kcal${kcalNote}</b></div>
    ${splits.length?`<h3 style="margin-top:16px">Parciales por km</h3>
      <table class="splits"><thead><tr><th>Km</th><th>Parcial</th><th>Ritmo</th><th>Acumulado</th></tr></thead>
      <tbody>${splits.map(sp=>`<tr><td>${sp.partial?fmt(sp.km,2)+" (final)":sp.km}</td>
        <td>${formatDuration(sp.splitSec)}</td><td>${formatPace(sp.paceSecPerKm)}</td>
        <td>${formatDuration(sp.elapsedSec)}</td></tr>`).join("")}</tbody></table>`
      :points.length?'<p class="small-text">Recorrido demasiado corto para parciales por km.</p>':""}
    ${r.targetKm||r.targetMin?`<p class="small-text">${esc(planTargetLabel(r))}.</p>`:""}
    <button class="secondary" style="width:100%;margin-top:14px" onclick="closeSheet()">Cerrar</button>
    <button class="danger" style="width:100%;margin-top:10px" onclick="delRun('${r.id}')">Borrar carrera</button>`);
  requestAnimationFrame(()=>drawRunDetailMap());
}
function delRun(id){
  if(confirm("¿Borrar esta carrera del historial?")){
    S.runs=S.runs.filter(r=>r.id!==id); save(); closeSheet(); render(); toast("Carrera borrada");
  }
}
/* --- Mapa propio en canvas con teselas OpenStreetMap --- */
function drawRunMap(){
  const canvas=document.getElementById("run-map");
  if(canvas&&runRec) drawRouteMap(canvas,runRec.points,{fit:false,zoom:16,accuracy:runRec.accuracy,emptyText:"Esperando señal GPS…"});
}
function drawRunDetailMap(){
  const canvas=document.getElementById("run-detail-map");
  const r=S.runs.find(x=>x.id===runDetailId);
  if(canvas&&r) drawRouteMap(canvas,r.points||[],{fit:true,emptyText:"Sin recorrido GPS"});
}
function drawRouteMap(canvas,points,opts={}){
  if(!canvas) return;
  const w=canvas.clientWidth||320, h=canvas.clientHeight||320;
  const dpr=Math.min(2,window.devicePixelRatio||1);
  if(canvas.width!==Math.round(w*dpr)||canvas.height!==Math.round(h*dpr)){
    canvas.width=Math.round(w*dpr); canvas.height=Math.round(h*dpr);
  }
  const ctx=canvas.getContext("2d");
  ctx.setTransform(dpr,0,0,dpr,0,0);
  ctx.fillStyle="#e6edf2"; ctx.fillRect(0,0,w,h);
  ctx.strokeStyle="#cfdbe4"; ctx.lineWidth=1;
  for(let x=0;x<w;x+=64){ ctx.beginPath(); ctx.moveTo(x,0); ctx.lineTo(x,h); ctx.stroke(); }
  for(let y=0;y<h;y+=64){ ctx.beginPath(); ctx.moveTo(0,y); ctx.lineTo(w,y); ctx.stroke(); }
  if(!points||!points.length){
    ctx.fillStyle="#5a6b7a"; ctx.font="15px -apple-system,sans-serif"; ctx.textAlign="center";
    ctx.fillText(opts.emptyText||"Sin recorrido",w/2,h/2);
    return;
  }
  let zoom,center;
  if(opts.fit&&points.length>1){
    let minX=Infinity,maxX=-Infinity,minY=Infinity,maxY=-Infinity;
    points.forEach(p=>{ const q=mercatorXY(p[0],p[1],0);
      minX=Math.min(minX,q.x); maxX=Math.max(maxX,q.x); minY=Math.min(minY,q.y); maxY=Math.max(maxY,q.y); });
    const spanX=Math.max(maxX-minX,0.0001), spanY=Math.max(maxY-minY,0.0001);
    zoom=Math.floor(Math.log2(Math.min((w-56)/spanX,(h-56)/spanY)));
    zoom=Math.max(2,Math.min(17,zoom));
    const scale=Math.pow(2,zoom);
    center={x:(minX+maxX)/2*scale,y:(minY+maxY)/2*scale};
  }else{
    zoom=opts.zoom||16;
    const last=points[points.length-1];
    center=mercatorXY(last[0],last[1],zoom);
  }
  const project=p=>{ const q=mercatorXY(p[0],p[1],zoom);
    return [q.x-center.x+w/2,q.y-center.y+h/2]; };
  /* Teselas OSM: descarga moderada, caché HTTP normal del navegador
     (el service worker no las intercepta ni precachea). */
  const n=Math.pow(2,zoom);
  const x0=Math.floor((center.x-w/2)/256), x1=Math.floor((center.x+w/2)/256);
  const y0=Math.floor((center.y-h/2)/256), y1=Math.floor((center.y+h/2)/256);
  for(let tx=x0;tx<=x1;tx++) for(let ty=y0;ty<=y1;ty++){
    if(ty<0||ty>=n) continue;
    const wrapped=((tx%n)+n)%n, key=zoom+"/"+wrapped+"/"+ty;
    let entry=tileCache.get(key);
    if(!entry){
      if(tileCache.size>240) tileCache.delete(tileCache.keys().next().value);
      const img=new Image();
      entry={img,ok:false,failed:false};
      tileCache.set(key,entry);
      img.onload=()=>{ entry.ok=true;
        if(canvas.isConnected){ if(canvas.id==="run-map") drawRunMap(); else drawRunDetailMap(); } };
      img.onerror=()=>{ entry.failed=true; };
      img.src="https://tile.openstreetmap.org/"+zoom+"/"+wrapped+"/"+ty+".png";
    }
    if(entry.ok) ctx.drawImage(entry.img,tx*256-(center.x-w/2),ty*256-(center.y-h/2),256.5,256.5);
  }
  /* Polilínea del recorrido (corte visual si hay hueco >45 s: pausa o pérdida de señal) */
  const trace=()=>{
    ctx.beginPath();
    points.forEach((p,i)=>{
      const [x,y]=project(p);
      if(i===0||p[2]-points[i-1][2]>45000) ctx.moveTo(x,y); else ctx.lineTo(x,y);
    });
  };
  ctx.lineJoin="round"; ctx.lineCap="round";
  trace(); ctx.strokeStyle="rgba(255,255,255,.9)"; ctx.lineWidth=8; ctx.stroke();
  trace(); ctx.strokeStyle="#ff7a1a"; ctx.lineWidth=4.5; ctx.stroke();
  const dot=(p,color,r)=>{
    const [x,y]=project(p);
    ctx.beginPath(); ctx.arc(x,y,r,0,Math.PI*2);
    ctx.fillStyle=color; ctx.fill(); ctx.lineWidth=2.5; ctx.strokeStyle="#fff"; ctx.stroke();
  };
  if(opts.accuracy&&points.length){
    const last=points[points.length-1], [x,y]=project(last);
    const mpp=156543.03392*Math.cos(last[0]*Math.PI/180)/Math.pow(2,zoom);
    const r=Math.max(8,Math.min(120,opts.accuracy/mpp));
    ctx.beginPath(); ctx.arc(x,y,r,0,Math.PI*2);
    ctx.fillStyle="rgba(25,184,201,.18)"; ctx.fill();
    ctx.strokeStyle="rgba(25,184,201,.55)"; ctx.lineWidth=1.5; ctx.stroke();
  }
  dot(points[0],"#37c978",6);
  dot(points[points.length-1],"#19b8c9",7);
}
let runResizeT=null;
window.addEventListener("resize",()=>{
  clearTimeout(runResizeT);
  runResizeT=setTimeout(()=>{ drawRunMap(); drawRunDetailMap(); },200);
});

/* ================= v0.6.0: salud desde Apple Salud (Atajo de iOS) =================
   iOS no permite a una PWA leer Apple Salud directamente (HealthKit es solo
   para apps nativas), así que los datos llegan en un archivo JSON o CSV que
   genera un Atajo de iOS. Todo se guarda en este iPhone (localStorage),
   igual que el resto; la copia JSON de seguridad incluye estos datos. */
/* HEALTH-PURE-START: funciones puras (sin DOM) probadas en Node extrayendo este bloque */
const HEALTH_DAY_ALIASES={
  date:["date","fecha","day","dia"],
  steps:["steps","pasos","stepCount"],
  sleepMinutes:["sleepMinutes","suenoMinutos","sleep_minutes"],
  sleepHours:["sleepHours","suenoHoras","sleep_hours","horasSueno","horasDeSueno"],
  restingHeartRate:["restingHeartRate","fcReposo","heartRate","frecuenciaCardiaca","fc","ppm","resting_heart_rate"],
  activeKcal:["activeKcal","caloriasActivas","activeCalories","energiaActiva","activeEnergy","kcalActivas","active_kcal"],
  weightKg:["weightKg","peso","weight","pesoKg","weight_kg"]
};
const HEALTH_WORKOUT_ALIASES={
  id:["id","clientId","identificador"],
  date:["date","fecha","day","dia"],
  type:["type","tipo","workoutType","actividad"],
  title:["title","titulo","name","nombre"],
  start:["start","inicio","startTime","horaInicio"],
  durationMinutes:["durationMinutes","duracionMinutos","duration","duracion","minutos"],
  distanceKm:["distanceKm","distanciaKm","distance","distancia"],
  activeKcal:["activeKcal","caloriasActivas","activeCalories","kcal","calorias"],
  avgHeartRate:["avgHeartRate","fcMedia","averageHeartRate","heartRateAvg","fcPromedio"],
  maxHeartRate:["maxHeartRate","fcMaxima","maximumHeartRate","heartRateMax","fcMax"]
};
function healthNum(v){
  if(v===null||v===undefined||v==="") return null;
  if(typeof v==="number") return isFinite(v)?v:null;
  let s=String(v).trim().replace(/\s/g,"");
  if(/^-?\d{1,3}(\.\d{3})+(,\d+)?$/.test(s)) s=s.replace(/\./g,""); /* miles en español: 9.100 */
  const n=parseFloat(s.replace(",",".").replace(/[^0-9.\-]/g,""));
  return isFinite(n)?n:null;
}
function healthDate(v){
  if(!v) return null;
  const s=String(v).trim();
  let m=s.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if(m) return m[1]+"-"+m[2]+"-"+m[3];
  m=s.match(/^(\d{1,2})[\/\-](\d{1,2})[\/\-](\d{4})/);
  if(m) return m[3]+"-"+m[2].padStart(2,"0")+"-"+m[1].padStart(2,"0");
  return null;
}
function healthPick(obj,aliases){
  for(const k of aliases){ if(obj[k]!==undefined&&obj[k]!==null&&obj[k]!=="") return obj[k]; }
  const lower={}; Object.keys(obj).forEach(k=>{lower[k.toLowerCase()]=obj[k];});
  for(const k of aliases){ const v=lower[k.toLowerCase()]; if(v!==undefined&&v!==null&&v!=="") return v; }
  return null;
}
function normalizeHealthDay(raw,source){
  if(!raw||typeof raw!=="object") return null;
  const date=healthDate(healthPick(raw,HEALTH_DAY_ALIASES.date));
  if(!date) return null;
  let sleepMinutes=healthNum(healthPick(raw,HEALTH_DAY_ALIASES.sleepMinutes));
  const sleepHours=healthNum(healthPick(raw,HEALTH_DAY_ALIASES.sleepHours));
  if(sleepMinutes===null&&sleepHours!==null) sleepMinutes=Math.round(sleepHours*60);
  const day={date,
    steps:healthNum(healthPick(raw,HEALTH_DAY_ALIASES.steps)),
    sleepMinutes,
    restingHeartRate:healthNum(healthPick(raw,HEALTH_DAY_ALIASES.restingHeartRate)),
    activeKcal:healthNum(healthPick(raw,HEALTH_DAY_ALIASES.activeKcal)),
    weightKg:healthNum(healthPick(raw,HEALTH_DAY_ALIASES.weightKg)),
    /* v0.6.2: true si la importación traía las sesiones de ese día (aunque
       cero): permite restar solo las sesiones externas del total activo. */
    sessionsKnown:raw.sessionsKnown===true,
    source:source||"Apple Salud",updatedAt:new Date().toISOString()};
  if(day.steps!==null) day.steps=Math.round(day.steps);
  if(day.sleepMinutes!==null) day.sleepMinutes=Math.round(day.sleepMinutes);
  return day;
}
function normalizeHealthWorkout(raw,source){
  if(!raw||typeof raw!=="object") return null;
  const date=healthDate(healthPick(raw,HEALTH_WORKOUT_ALIASES.date))||
    healthDate(healthPick(raw,HEALTH_WORKOUT_ALIASES.start));
  const type=healthPick(raw,HEALTH_WORKOUT_ALIASES.type);
  if(!date||!type) return null;
  return {id:String(healthPick(raw,HEALTH_WORKOUT_ALIASES.id)||""),
    date,type:String(type),
    title:String(healthPick(raw,HEALTH_WORKOUT_ALIASES.title)||""),
    start:String(healthPick(raw,HEALTH_WORKOUT_ALIASES.start)||""),
    durationMinutes:healthNum(healthPick(raw,HEALTH_WORKOUT_ALIASES.durationMinutes))||0,
    distanceKm:healthNum(healthPick(raw,HEALTH_WORKOUT_ALIASES.distanceKm)),
    activeKcal:healthNum(healthPick(raw,HEALTH_WORKOUT_ALIASES.activeKcal)),
    avgHeartRate:healthNum(healthPick(raw,HEALTH_WORKOUT_ALIASES.avgHeartRate)),
    maxHeartRate:healthNum(healthPick(raw,HEALTH_WORKOUT_ALIASES.maxHeartRate)),
    source:source||"Apple Salud"};
}
function parseHealthCsv(text,source){
  const lines=text.split(/\r?\n/).filter(l=>l.trim());
  if(lines.length<2) return {days:[],workouts:[],hasWorkoutsKey:false};
  const delim=lines[0].includes(";")?";":",";
  const headers=lines[0].split(delim).map(h=>h.trim().replace(/^"|"$/g,""));
  const days=[],workouts=[];
  for(const line of lines.slice(1)){
    const cells=line.split(delim).map(c=>c.trim().replace(/^"|"$/g,""));
    const obj={}; headers.forEach((h,i)=>{obj[h]=cells[i];});
    const day=normalizeHealthDay(obj,source); if(day) days.push(day);
    const w=normalizeHealthWorkout(obj,source); if(w) workouts.push(w);
  }
  return {days,workouts,hasWorkoutsKey:false};
}
/* Acepta el JSON documentado de Björn Fit, variantes tolerantes y CSV.
   Formato recomendado:
   {"app":"BjornFitHealth","version":1,"exportedAt":"…",
    "days":[{"date":"2026-12-28","steps":8432,"sleepHours":7.4,
             "restingHeartRate":58,"activeKcal":512,"weightKg":64.8}],
    "workouts":[{"date":"2026-12-28","type":"running","durationMinutes":32,
                 "distanceKm":5.4,"activeKcal":340}]} */
function parseHealthImport(text){
  const t=String(text||"").trim();
  if(!t) throw new Error("Archivo vacío");
  if(t[0]==="{"||t[0]==="["){
    const data=JSON.parse(t);
    const root=Array.isArray(data)?{days:data}:(data.health||data.salud||data);
    const source=root.source||"Apple Salud";
    const rawDays=root.days||root.dias||(root.date||root.fecha?[root]:[]);
    const hasWorkoutsKey=Array.isArray(root.workouts)||Array.isArray(root.entrenamientos);
    const rawWorkouts=root.workouts||root.entrenamientos||[];
    const workouts=rawWorkouts.map(w=>normalizeHealthWorkout(w,source)).filter(Boolean);
    const days=rawDays.map(d=>normalizeHealthDay(d,source)).filter(Boolean);
    /* sessionsKnown: el archivo traía la clave workouts (aunque vacía), así
       que las sesiones de esos días son conocidas. Con sesiones de un solo
       día y varios días en el archivo, solo ese día queda marcado (salvo
       que el archivo sea de un único día). Archivos antiguos sin workouts:
       sessionsKnown=false. */
    if(hasWorkoutsKey){
      const workoutDates=new Set(workouts.map(w=>w.date));
      days.forEach(d=>{
        if(!workouts.length||workoutDates.has(d.date)||days.length===1)
          d.sessionsKnown=true;
      });
    }
    return {days,workouts,hasWorkoutsKey};
  }
  return parseHealthCsv(t,"Apple Salud");
}
function healthWorkoutKey(w){
  return w.id?("id:"+w.id):("auto:"+w.date+"|"+String(w.type).toLowerCase()+"|"+(w.start||"")+"|"+w.durationMinutes);
}
/* Fusión sin duplicar: días por fecha campo a campo (el entrante no nulo
   gana) y entrenamientos por id o fecha+tipo+inicio+duración. */
function mergeHealthData(existing,incoming){
  const days={};
  Object.values(existing.days||{}).forEach(d=>{days[d.date]={...d};});
  let newDays=0;
  (incoming.days||[]).forEach(d=>{
    if(!days[d.date]){days[d.date]={...d};newDays++;}
    else{
      const cur=days[d.date];
      ["steps","sleepMinutes","restingHeartRate","activeKcal","weightKg"].forEach(k=>{
        if(d[k]!==null&&d[k]!==undefined) cur[k]=d[k];
      });
      if(d.sessionsKnown) cur.sessionsKnown=true; /* nunca se degrada a desconocido */
      cur.source=d.source||cur.source; cur.updatedAt=d.updatedAt||cur.updatedAt;
    }
  });
  const byKey=new Map();
  (existing.workouts||[]).forEach(w=>byKey.set(healthWorkoutKey(w),{...w}));
  let newWorkouts=0;
  (incoming.workouts||[]).forEach(w=>{
    const k=healthWorkoutKey(w);
    if(!byKey.has(k)){byKey.set(k,{...w});newWorkouts++;}
    else{
      const cur=byKey.get(k);
      if(w.title) cur.title=w.title;
      if(w.start) cur.start=w.start;
      if(w.durationMinutes) cur.durationMinutes=w.durationMinutes;
      if(w.distanceKm!==null&&w.distanceKm!==undefined) cur.distanceKm=w.distanceKm;
      if(w.activeKcal!==null&&w.activeKcal!==undefined) cur.activeKcal=w.activeKcal;
      if(w.avgHeartRate!==null&&w.avgHeartRate!==undefined) cur.avgHeartRate=w.avgHeartRate;
      if(w.maxHeartRate!==null&&w.maxHeartRate!==undefined) cur.maxHeartRate=w.maxHeartRate;
    }
  });
  const workouts=[...byKey.values()].sort((a,b)=>a.date.localeCompare(b.date)||String(a.start).localeCompare(String(b.start)));
  return {days,workouts,newDays,newWorkouts};
}
/* HEALTH-PURE-END */
function normalizeHealthState(){
  if(!S.health||typeof S.health!=="object") S.health={days:{},workouts:[],lastSync:null,source:""};
  if(!S.health.days||typeof S.health.days!=="object"||Array.isArray(S.health.days)){
    const days={};
    (Array.isArray(S.health.days)?S.health.days:[]).forEach(d=>{if(d&&d.date)days[d.date]=d;});
    S.health.days=days;
  }
  if(!Array.isArray(S.health.workouts)) S.health.workouts=[];
  if(!("lastSync" in S.health)) S.health.lastSync=null;
  Object.values(S.health.days).forEach(d=>{
    if(d&&d.sessionsKnown===undefined) d.sessionsKnown=false;
  });
  S.health.workouts.forEach(w=>{
    if(w&&w.avgHeartRate===undefined) w.avgHeartRate=null;
    if(w&&w.maxHeartRate===undefined) w.maxHeartRate=null;
  });
}
function healthDaysSorted(){
  normalizeHealthState();
  return Object.values(S.health.days).sort((a,b)=>a.date.localeCompare(b.date));
}
function healthCardHtml(){
  const days=healthDaysSorted();
  if(!days.length) return "";
  const today=todayStr();
  const day=days.find(d=>d.date===today)||days[days.length-1];
  const isToday=day.date===today;
  const rows=[];
  if(day.steps!==null&&day.steps!==undefined) rows.push(["👣 Pasos"+(isToday?" hoy":""),fmt(day.steps)]);
  if(day.sleepMinutes) rows.push(["😴 Sueño anoche",Math.floor(day.sleepMinutes/60)+" h "+String(day.sleepMinutes%60).padStart(2,"0")+" min"]);
  if(day.restingHeartRate) rows.push(["❤️ FC en reposo/reciente",fmt(day.restingHeartRate)+" ppm"]);
  if(day.activeKcal!==null&&day.activeKcal!==undefined) rows.push(["🔥 Calorías activas"+(isToday?" hoy":""),fmt(day.activeKcal)+" kcal"]);
  if(day.weightKg) rows.push(["⚖️ Peso",fmt(day.weightKg,1)+" kg"]);
  const week=days.filter(d=>d.steps!==null&&d.steps!==undefined).slice(-7);
  const lastSync=S.health.lastSync?new Date(S.health.lastSync):null;
  return `<div class="card"><h3>❤️ Salud</h3>
    ${isToday?"":`<p class="small-text">Últimos datos: ${dayLabel(day.date)}</p>`}
    ${rows.length?rows.map(([l,v])=>`<div class="row" style="justify-content:space-between;margin:4px 0"><span>${l}</span><b>${v}</b></div>`).join(""):'<p class="small-text">Aún no hay datos de salud que mostrar.</p>'}
    ${week.length>1?`<p class="small-text">Pasos últimos días: ${week.map(d=>dayLabel(d.date)+" "+fmt(d.steps)).join(" · ")}</p>`:""}
    ${lastSync?`<p class="small-text">Última importación: ${lastSync.toLocaleDateString("es-ES",{day:"numeric",month:"short"})}, ${lastSync.toLocaleTimeString("es-ES",{hour:"2-digit",minute:"2-digit"})} · ${esc(day.source||"Apple Salud")}</p>`:""}
  </div>`;
}
function importHealthFile(input){
  const file=input.files&&input.files[0]; if(!file) return;
  file.text().then(t=>{
    try{
      const incoming=parseHealthImport(t);
      if(!incoming.days.length&&!incoming.workouts.length) throw new Error("sin datos");
      normalizeHealthState();
      const merged=mergeHealthData(S.health,incoming);
      S.health.days=merged.days; S.health.workouts=merged.workouts;
      S.health.lastSync=new Date().toISOString(); S.health.source="Apple Salud";
      /* v0.6.2: si una sesión de Salud empareja con una carrera/sesión de la
         app, la enriquece (FC, kcal) sin pisar datos mejores. La sesión de
         Salud se queda guardada, pero al contar calorías se deduplica. */
      const external=incoming.workouts.filter(w=>!isBjornFitHealthId(w.id))
        .map(unifiedHealthWorkout);
      const internal=[...S.runs.map(unifiedAppRun),
                      ...S.sessions.map(unifiedStrengthSession)];
      matchSessions(internal,external).matches.forEach(m=>{
        const target=m.internal.kind==="run"
          ?S.runs.find(r=>r.id===m.internal.refId)
          :S.sessions.find(x=>x.id===m.internal.refId);
        if(!target) return;
        if(!target.avgHeartRate&&m.external.avgHeartRate)
          target.avgHeartRate=m.external.avgHeartRate;
        if(!target.maxHeartRate&&m.external.maxHeartRate)
          target.maxHeartRate=m.external.maxHeartRate;
        if(!target.caloriesKcal&&m.external.kcal>0)
          target.caloriesKcal=Math.round(m.external.kcal);
      });
      /* Peso importado -> perfil si es el más reciente */
      const withWeight=healthDaysSorted().filter(d=>d.weightKg);
      if(withWeight.length){
        const last=withWeight[withWeight.length-1];
        const lastWeightDate=S.weights.length?[...S.weights].sort((a,b)=>a.date.localeCompare(b.date)).pop().date:null;
        if(last.weightKg>=25&&last.weightKg<=400&&(!lastWeightDate||last.date>=lastWeightDate)){
          S.profile.weight=last.weightKg;
          S.weights=S.weights.filter(w=>w.date!==last.date);
          S.weights.push({date:last.date,kg:last.weightKg});
        }
      }
      save(); render();
      toast("Salud importada: "+incoming.days.length+" día(s), "+incoming.workouts.length+" entrenamiento(s) 💚");
    }catch(e){ toast("Ese archivo no parece de salud de Björn Fit (JSON o CSV)"); }
    input.value="";
  });
}
function healthSectionHtml(){
  const days=healthDaysSorted();
  return `<div class="card"><h3>❤️ Salud · Apple Salud</h3>
    <p class="small-text">iOS no permite a una web/PWA leer Apple Salud directamente (eso solo pueden hacerlo las apps nativas), así que Björn Fit importa tus datos desde un archivo que genera un <b>Atajo de iOS</b>. Todo queda guardado solo en este iPhone, sin cuentas ni nube.</p>
    ${days.length?healthCardHtml():'<p class="small-text">Todavía no has importado datos de salud.</p>'}
    <div class="row" style="flex-wrap:wrap">
      <label style="margin:0;background:var(--accent);border-radius:12px;padding:11px 16px;color:#fff;font-weight:600;cursor:pointer">
        Importar desde Apple Salud<input type="file" accept="application/json,.json,.csv,text/csv,text/plain" hidden onchange="importHealthFile(this)"></label>
      <a href="salud-ejemplo.json" download style="color:var(--accent2);font-weight:600">Ver archivo de ejemplo</a>
    </div>
    <details style="margin-top:12px"><summary style="font-weight:600;cursor:pointer">Cómo crear el Atajo en tu iPhone (una sola vez, 5 minutos)</summary>
    <ol class="small-text" style="line-height:1.55">
      <li>Abre la app <b>Atajos</b> y toca <b>+</b> para crear uno nuevo. Llámalo <b>«Björn Fit Salud»</b>.</li>
      <li>Añade la acción <b>«Buscar muestras de salud»</b>: tipo <b>Pasos</b>, fecha de inicio <b>hoy</b>. Después añade <b>«Calcular estadísticas»</b> con <b>Suma</b> sobre esas muestras y guarda el resultado con <b>«Definir variable»</b> llamada <b>Pasos</b>.</li>
      <li>Repite con <b>Energía activa</b> de hoy (suma → variable <b>CaloriasActivas</b>).</li>
      <li>Para el <b>peso</b>: «Buscar muestras de salud» tipo <b>Peso</b>, orden <b>fecha descendente</b>, límite <b>1</b>; guarda el valor en la variable <b>Peso</b>.</li>
      <li>Para la <b>frecuencia cardíaca en reposo</b>: igual que el peso, tipo <b>Frecuencia cardíaca en reposo</b>, la más reciente → variable <b>FCReposo</b>.</li>
      <li>Para el <b>sueño</b>: «Buscar muestras de salud» tipo <b>Análisis del sueño</b> de anoche y suma su duración en horas → variable <b>SuenoHoras</b>. Si te resulta complicado, puedes dejarlo fuera: Björn Fit acepta los datos que haya.</li>
      <li><b>Sesiones de hoy (recomendado, para no contar dos veces lo que ya registras en la app):</b> añade <b>«Buscar entrenamientos»</b> con fecha de inicio <b>hoy</b>. De cada entrenamiento quédate con su tipo, hora de inicio, duración en minutos, distancia en km, calorías activas y, si el atajo te lo da, la frecuencia cardíaca media. Si hoy no hubo ninguna sesión, deja la lista vacía como en la plantilla (<code>"workouts":[]</code>): así Björn Fit sabe que no hubo sesiones y no duplica calorías. Si hubo varias, repite el objeto de sesión por cada una, separados por comas.</li>
      <li>Añade la acción <b>«Texto»</b> y pega esta plantilla, sustituyendo cada hueco por su variable (toca donde va el número y elige la variable en la barra de encima del teclado):<br>
      <code style="display:block;white-space:pre-wrap;background:var(--card2);border:1px solid var(--border);border-radius:10px;padding:10px;margin:8px 0;color:var(--text)">{"app":"BjornFitHealth","version":1,"days":[{"date":"FECHA-DE-HOY","steps":Pasos,"sleepHours":SuenoHoras,"restingHeartRate":FCReposo,"activeKcal":CaloriasActivas,"weightKg":Peso}],"workouts":[{"date":"FECHA-DE-HOY","type":"running","start":"HORA-DE-INICIO-ISO","durationMinutes":32,"distanceKm":5.4,"activeKcal":340,"avgHeartRate":152}]}</code>
      Para la fecha, inserta la variable <b>Fecha actual</b> con formato <b>yyyy-MM-dd</b> (toca la variable insertada y elige «Formato de fecha» → personalizado). Para <b>start</b> usa la fecha de inicio del entrenamiento en formato ISO (p. ej. <code>2026-12-28T07:30:00+01:00</code>); <b>type</b> puede ser <code>running</code>, <code>strength</code> u otro tipo de Salud. Los archivos antiguos sin <code>workouts</code> siguen importando igual.</li>
      <li>Añade <b>«Guardar archivo»</b> con ese texto, nombre <b>bjornfit-salud.json</b>, en <b>Archivos → En mi iPhone</b> (o iCloud Drive). Desactiva «Preguntar dónde guardar» si quieres que sea automático.</li>
      <li>La primera vez que lo ejecutes, iOS te pedirá permiso para leer cada tipo de dato de Salud: acepta los que quieras compartir.</li>
      <li>Para usarlo: ejecuta el atajo (puedes añadirlo a la pantalla de inicio o automatizarlo cada mañana en Atajos → Automatización), abre Björn Fit → <b>Perfil → Importar desde Apple Salud</b> y elige <b>bjornfit-salud.json</b>. Importar el mismo archivo dos veces no duplica nada.</li>
    </ol>
    <p class="small-text">También se acepta un CSV con cabeceras equivalentes (fecha,pasos,suenoHoras,fcReposo,caloriasActivas,peso) por si te resulta más fácil generarlo de otra forma.</p>
    </details>
  </div>`;
}

const TABS=[["hoy","🏠","Hoy"],["nutricion","🥗","Nutrición"],["recetas","📖","Recetas"],["entreno","🏋️","Entreno"],["progreso","📈","Progreso"],["perfil","👤","Perfil"]];
function render(){
  ensurePlan();
  refreshHistorySnapshot(); /* snapshot de hoy al usar la app / cambiar datos */
  const views={hoy:viewHoy,nutricion:viewNutricion,recetas:viewRecetas,entreno:viewEntreno,progreso:viewProgreso,perfil:viewPerfil};
  $("#app").innerHTML = S.onboarded
    ? `<main>${views[tab]()}</main><nav id="tabs">${TABS.map(([id,ic,l])=>
        `<button class="${tab===id?"active":""}" onclick="tab='${id}';render();window.scrollTo(0,0)"><span class="ic">${ic}</span>${l}</button>`).join("")}</nav>`
    : `<main>${viewOnboarding()}</main>`;
  window.scrollTo(0,window.scrollY);
  drawRunMap(); updateRunHud();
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

const runDraftRecovered=loadRunDraft();
ensureSeededIvanRecipes();
render();
if(runDraftRecovered) setTimeout(()=>toast("🏃 Grabación de carrera recuperada en pausa: mírala en Entreno"),2300);
if("serviceWorker" in navigator){
  window.addEventListener("load",()=>navigator.serviceWorker.register("sw.js").catch(()=>{}));
}
