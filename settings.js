// LifeOS Account Settings v1.1
const AccountExport = {busy:false, request:0};
function openAccountSettings() {
  if (!LifeOS.initialized) return alert('Дождись подключения к серверу');
  document.getElementById('account-settings-version').textContent=LifeOS.version;
  showScreen('account-settings');
}
function openAccountExport() { showScreen('account-export'); }
function setupAccountExport() {
  const form=document.getElementById('account-export-form');
  const period=document.getElementById('account-export-period');
  const dates=document.getElementById('account-export-dates');
  const from=document.getElementById('account-export-from');
  const to=document.getElementById('account-export-to');
  const list=document.getElementById('account-export-sheets');
  const status=document.getElementById('account-export-status');
  const preview=document.getElementById('account-export-preview');
  const keys={profile:'Профиль',summary:'Общая статистика',workouts:'История тренировок',sets:'Все подходы',programs:'Тренировочные программы',records:'Личные рекорды',progress:'Прогресс упражнений',attendance:'Посещаемость',xp:'Журнал XP',achievements:'Достижения',body:'Замеры тела'};
  Object.entries(keys).forEach(([key,name])=>{
    const label=document.createElement('label');label.className='account-check';
    const input=document.createElement('input');input.type='checkbox';input.name='sheet';input.value=key;input.checked=true;
    label.append(input,document.createTextNode(name));list.append(label);
  });
  let file=null;
  const download=document.getElementById('account-export-download');
  const save=document.getElementById('account-export-save');
  const invalidate=()=>{file=null;save.hidden=true;AccountExport.request++;status.textContent='';preview.replaceChildren();};
  period.addEventListener('change',()=>{dates.hidden=period.value!=='custom';from.required=to.required=!dates.hidden;invalidate();});
  form.addEventListener('change',invalidate);
  document.getElementById('account-export-all').onclick=()=>{const inputs=[...list.querySelectorAll('input')];const next=!inputs.every(i=>i.checked);inputs.forEach(i=>i.checked=next);invalidate();};
  save.onclick=()=>{
    if(!file)return;
    const url=URL.createObjectURL(file.blob);
    const a=document.createElement('a');a.href=url;a.download=file.name;
    document.body.append(a);a.click();a.remove();
    setTimeout(()=>URL.revokeObjectURL(url),60000);
    status.textContent='Запрос на скачивание отправлен. Проверь загрузки устройства.';
  };
  download.onclick=()=>{if(form.reportValidity())run(true);};
  form.addEventListener('submit',e=>{e.preventDefault();run(false);});
  async function run(exportFile){
    if(AccountExport.busy)return;
    const sheets=[...list.querySelectorAll('input:checked')].map(i=>i.value);
    if(!sheets.length){status.textContent='Выбери хотя бы один лист';return;}
    const data={period:period.value,sheets};
    if(period.value==='custom'){if(!from.value||!to.value||from.value>to.value){status.textContent='Проверь даты';return;}data.from=from.value;data.to=to.value;}
    const request=++AccountExport.request;AccountExport.busy=true;
    const controls=[...form.querySelectorAll('input,select,button')];controls.forEach(c=>c.disabled=true);
    file=null;save.hidden=true;
    status.textContent=exportFile?'Формируем Excel… Это может занять минуту.':'Получаем данные…';preview.replaceChildren();
    try {
      const result=await api(exportFile?'exportAccountXlsx':'getExportPreview',data);
      if(request!==AccountExport.request)return;
      if(exportFile){
        const raw=atob(result.base64);
        if(raw.length!==result.size || raw.length>5*1024*1024 || raw.slice(0,2)!=='PK')throw new Error('Некорректный файл XLSX');
        const bytes=Uint8Array.from(raw,c=>c.charCodeAt(0));
        file={blob:new Blob([bytes],{type:'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'}),name:String(result.filename||'LifeOS_Export.xlsx').replace(/[\\/]/g,'_')};
        save.hidden=false;status.textContent='Excel готов. Нажми «Сохранить файл».';return;
      }
      status.textContent=`Период: ${result.period.from||'За всё время'} — ${result.period.to} · ${result.timezone}`;
      result.sheets.forEach(s=>{const row=document.createElement('div');row.className='account-preview-row';const name=document.createElement('span');name.textContent=s.name;const count=document.createElement('strong');count.textContent=String(s.rows);row.append(name,count);preview.append(row);});
    } catch(error){if(request===AccountExport.request)status.textContent=error.message||'Ошибка загрузки';}
    finally{AccountExport.busy=false;controls.forEach(c=>c.disabled=false);}
  }
}
document.addEventListener('DOMContentLoaded',setupAccountExport);
