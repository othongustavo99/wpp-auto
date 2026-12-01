const controls=document.querySelector('#sessionState + .actions');
const state=document.getElementById('sessionState');

if(controls&&state){
 const button=document.createElement('button');
 button.type='button';button.className='secondary';button.textContent='Refazer pareamento de teste';
 button.addEventListener('click',async()=>{
  if(!confirm('Refazer o pareamento apenas da sessão de teste? As credenciais desta sessão serão removidas e será necessário ler um novo QR. O volume e as demais sessões não serão apagados.'))return;
  button.disabled=true;
  try{
   const response=await fetch('/admin/api/waha-session/reset',{method:'POST',credentials:'same-origin',headers:{'X-Connect-Admin':'1'}});
   const result=await response.json().catch(()=>({error:'Falha de comunicação'}));
   if(!response.ok)throw Error(result.error||'Não foi possível refazer o pareamento');
   location.reload();
  }catch(error){state.replaceChildren(Object.assign(document.createElement('p'),{textContent:error.message,className:'error'}));button.disabled=false;}
 });
 controls.append(button);
}
