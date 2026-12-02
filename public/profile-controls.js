const form=document.getElementById('settingsForm');
const actions=form?.querySelector('.actions');

if(form&&actions){
 const fieldset=document.createElement('fieldset');
 const legend=document.createElement('legend');legend.textContent='Controle da conversa';fieldset.append(legend);
 const expiry=document.createElement('label');expiry.textContent='Expiração após inatividade (horas)';
 const expiryInput=document.createElement('input');expiryInput.id='sessionTtlHours';expiryInput.type='number';expiryInput.min='1';expiryInput.max='168';expiryInput.step='1';expiryInput.required=true;expiry.append(expiryInput);
 const attempts=document.createElement('label');attempts.textContent='Tentativas de seleção inválida';
 const attemptsInput=document.createElement('input');attemptsInput.id='maxSelectionAttempts';attemptsInput.type='number';attemptsInput.min='0';attemptsInput.max='5';attemptsInput.step='1';attemptsInput.required=true;attempts.append(attemptsInput);
 const hint=document.createElement('p');hint.className='hint';hint.textContent='Após a expiração, uma nova mensagem inicia outro atendimento. O limite controla quantos lembretes curtos são enviados durante a escolha de unidade.';
 fieldset.append(expiry,attempts,hint);form.insertBefore(fieldset,actions);
}
