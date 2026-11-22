const payments=[
    {id:1,name:"Internet Broadband",amount:999,category:"Bills",method:"HDFC Bank •••• 4589",frequency:"Monthly",date:"2026-11-22",status:"Overdue",reminder:3},
    {id:2,name:"Netflix",amount:649,category:"Subscriptions",method:"HDFC Bank •••• 4589",frequency:"Monthly",date:"2026-11-24",status:"Upcoming",reminder:1},
    {id:3,name:"Electricity",amount:2650,category:"Bills",method:"ICICI Bank •••• 9214",frequency:"Monthly",date:"2026-11-26",status:"Upcoming",reminder:3},
    {id:4,name:"Health Insurance",amount:4200,category:"Insurance",method:"Axis Bank •••• 6731",frequency:"Yearly",date:"2026-11-29",status:"Upcoming",reminder:7},
    {id:5,name:"Apartment Rent",amount:9500,category:"Rent",method:"HDFC Bank •••• 4589",frequency:"Monthly",date:"2026-11-01",status:"Paid",reminder:3},
    {id:6,name:"Gym Membership",amount:1500,category:"Subscriptions",method:"UPI / Digital",frequency:"Monthly",date:"2026-11-05",status:"Paid",reminder:1},
    {id:7,name:"Mobile Postpaid",amount:852,category:"Bills",method:"HDFC Bank •••• 4589",frequency:"Monthly",date:"2026-11-10",status:"Paid",reminder:3}
];
let currentStatus="All";
let calendarYear=2026,calendarMonth=10;

const formatCurrency=value=>new Intl.NumberFormat("en-IN",{style:"currency",currency:"INR",maximumFractionDigits:0}).format(value);
const list=document.getElementById("payment-list");
const modal=document.getElementById("payment-modal");
const form=document.getElementById("payment-form");

function showToast(message){const toast=document.getElementById("toast");toast.textContent=message;toast.classList.add("visible");clearTimeout(showToast.timer);showToast.timer=setTimeout(()=>toast.classList.remove("visible"),2600);}
function iconClass(category){return category==="Subscriptions"?"subscription":category==="Bills"?"utility":category==="Insurance"?"insurance":category==="Rent"?"rent":"utility";}
function shortName(name){return name.split(" ").map(word=>word[0]).join("").slice(0,3).toUpperCase();}
function dateText(date){return new Intl.DateTimeFormat("en-IN",{day:"numeric",month:"short",year:"numeric"}).format(new Date(`${date}T12:00:00`));}
function reminderText(days){return days==0?"No reminder":days==7?"1 week before":`${days} day${days==1?"":"s"} before`;}

function renderPayments(){
    const visible=payments.filter(payment=>currentStatus==="All"||payment.status===currentStatus);
    list.innerHTML=visible.map(payment=>`
        <article class="payment-row" data-payment-id="${payment.id}">
            <div class="payment-icon ${iconClass(payment.category)}">${shortName(payment.name)}</div>
            <div class="payment-copy"><strong>${payment.name}</strong><span>${payment.category} · ${payment.frequency}</span></div>
            <div class="payment-date"><strong>${dateText(payment.date)}</strong><span>${payment.method}</span></div>
            <div class="payment-status"><span class="status-badge ${payment.status.toLowerCase()}">${payment.status}</span></div>
            <strong class="payment-amount">${formatCurrency(payment.amount)}</strong>
            <div class="payment-actions"><button class="icon-button payment-menu-toggle" type="button" aria-label="Actions for ${payment.name}" aria-expanded="false"><svg viewBox="0 0 24 24"><circle cx="5" cy="12" r="1"/><circle cx="12" cy="12" r="1"/><circle cx="19" cy="12" r="1"/></svg></button><div class="card-menu" hidden><button type="button" data-action="paid">Mark as paid</button><button type="button" data-action="edit">Edit payment</button><button type="button" data-action="delete" class="danger">Delete payment</button></div></div>
        </article>`).join("")||'<p style="padding:1.25rem;color:#929e96;font-size:.78rem">No payments match this status.</p>';
    document.getElementById("upcoming-count").textContent=payments.filter(p=>p.status==="Upcoming").length;
    document.getElementById("paid-count").textContent=payments.filter(p=>p.status==="Paid").length;
    document.getElementById("overdue-count").textContent=payments.filter(p=>p.status==="Overdue").length;
    const monthly=payments.filter(p=>p.frequency==="Monthly"&&p.status!=="Paid").reduce((sum,p)=>sum+p.amount,0)+payments.filter(p=>p.frequency==="Monthly"&&p.status==="Paid").reduce((sum,p)=>sum+p.amount,0);
    document.getElementById("monthly-total").textContent=formatCurrency(monthly);
    renderReminders();
    renderCalendar();
}
function renderReminders(){
    const upcoming=payments.filter(p=>p.status==="Upcoming").slice(0,3);
    document.getElementById("reminder-count").textContent=`${upcoming.length} active`;
    document.getElementById("reminder-list").innerHTML=upcoming.map(payment=>`
        <div class="reminder-item"><span class="reminder-icon"><svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="1.8"><path d="M18 16H6l2-2V9a4 4 0 0 1 8 0v5ZM10 19h4"/></svg></span><div><strong>${payment.name}</strong><span>${reminderText(payment.reminder)}</span></div><strong>${formatCurrency(payment.amount)}</strong></div>`).join("");
}
function renderCalendar(){
    const title=new Intl.DateTimeFormat("en-IN",{month:"long",year:"numeric"}).format(new Date(calendarYear,calendarMonth,1));
    document.getElementById("calendar-title").textContent=title;
    const first=new Date(calendarYear,calendarMonth,1);
    const mondayOffset=(first.getDay()+6)%7;
    const daysInMonth=new Date(calendarYear,calendarMonth+1,0).getDate();
    const previousDays=new Date(calendarYear,calendarMonth,0).getDate();
    let html="";
    for(let i=0;i<42;i++){
        let day,muted=false;
        if(i<mondayOffset){day=previousDays-mondayOffset+i+1;muted=true;}
        else if(i>=mondayOffset+daysInMonth){day=i-mondayOffset-daysInMonth+1;muted=true;}
        else day=i-mondayOffset+1;
        const date=`${calendarYear}-${String(calendarMonth+1).padStart(2,"0")}-${String(day).padStart(2,"0")}`;
        const matches=payments.filter(payment=>payment.date===date);
        const state=matches.find(p=>p.status==="Overdue")?"overdue":matches.find(p=>p.status==="Paid")?"paid":matches.length?"has-payment":"";
        html+=`<button type="button" class="calendar-day ${muted?"muted":""} ${calendarYear===2026&&calendarMonth===10&&day===22?"today":""} ${state}" data-date="${date}" aria-label="${day} ${title}${matches.length?", payment scheduled":""}">${day}</button>`;
    }
    document.getElementById("calendar-grid").innerHTML=html;
}
function openPayment(payment=null){
    form.reset();document.getElementById("payment-id").value=payment?.id||"";
    document.getElementById("payment-modal-eyebrow").textContent=payment?"EDIT RECURRING PAYMENT":"NEW RECURRING PAYMENT";
    document.getElementById("payment-modal-title").textContent=payment?"Edit recurring payment":"Add recurring payment";
    document.getElementById("save-payment").textContent=payment?"Save changes":"Add payment";
    if(payment){document.getElementById("payment-name").value=payment.name;document.getElementById("payment-category").value=payment.category;document.getElementById("payment-amount").value=payment.amount;document.getElementById("payment-frequency").value=payment.frequency;document.getElementById("payment-method").value=payment.method;document.getElementById("payment-date").value=payment.date;document.getElementById("payment-reminder").value=String(payment.reminder);}
    modal.hidden=false;document.body.style.overflow="hidden";
}
function closeModal(modalElement){modalElement.hidden=true;document.body.style.overflow="";}
document.getElementById("open-payment").addEventListener("click",()=>openPayment());
form.addEventListener("submit",event=>{
    event.preventDefault();
    const id=Number(document.getElementById("payment-id").value);
    const data={name:document.getElementById("payment-name").value.trim(),category:document.getElementById("payment-category").value,amount:Number(document.getElementById("payment-amount").value),frequency:document.getElementById("payment-frequency").value,method:document.getElementById("payment-method").value,date:document.getElementById("payment-date").value,reminder:Number(document.getElementById("payment-reminder").value),status:"Upcoming"};
    if(id){const payment=payments.find(p=>p.id===id);Object.assign(payment,data);showToast("Recurring payment updated");}
    else{payments.push({id:Date.now(),...data});showToast("Recurring payment added");}
    renderPayments();closeModal(modal);
});
list.addEventListener("click",event=>{
    const row=event.target.closest(".payment-row");if(!row)return;
    const payment=payments.find(p=>p.id===Number(row.dataset.paymentId));if(!payment)return;
    const toggle=event.target.closest(".payment-menu-toggle");
    if(toggle){const menu=row.querySelector(".card-menu");const open=menu.hidden;document.querySelectorAll(".card-menu").forEach(item=>item.hidden=true);document.querySelectorAll(".payment-menu-toggle").forEach(item=>item.setAttribute("aria-expanded","false"));menu.hidden=!open;toggle.setAttribute("aria-expanded",String(open));return;}
    const action=event.target.closest("[data-action]");if(!action)return;
    document.querySelectorAll(".card-menu").forEach(item=>item.hidden=true);
    if(action.dataset.action==="edit")openPayment(payment);
    if(action.dataset.action==="paid"){payment.status="Paid";renderPayments();showToast(`${payment.name} marked as paid`);}
    if(action.dataset.action==="delete"&&confirm(`Delete ${payment.name}?`)){payments.splice(payments.findIndex(p=>p.id===payment.id),1);renderPayments();showToast("Recurring payment deleted");}
});
document.querySelectorAll(".status-tabs button").forEach(button=>button.addEventListener("click",()=>{document.querySelectorAll(".status-tabs button").forEach(item=>item.classList.remove("active"));button.classList.add("active");currentStatus=button.dataset.status;renderPayments();}));
document.getElementById("previous-month").addEventListener("click",()=>{calendarMonth--;if(calendarMonth<0){calendarMonth=11;calendarYear--;}renderCalendar();});
document.getElementById("next-month").addEventListener("click",()=>{calendarMonth++;if(calendarMonth>11){calendarMonth=0;calendarYear++;}renderCalendar();});
document.querySelectorAll(".modal-close").forEach(button=>button.addEventListener("click",()=>closeModal(button.closest(".modal-backdrop"))));
document.querySelectorAll(".modal-backdrop").forEach(backdrop=>backdrop.addEventListener("mousedown",event=>{if(event.target===backdrop)closeModal(backdrop)}));
document.addEventListener("keydown",event=>{if(event.key==="Escape")document.querySelectorAll(".modal-backdrop:not([hidden])").forEach(closeModal)});
document.getElementById("calendar-grid").addEventListener("click",event=>{const day=event.target.closest(".calendar-day");if(day)showToast(day.dataset.date=== "2026-11-22"?"Today: 1 payment overdue":"Selected "+dateText(day.dataset.date));});
renderPayments();
