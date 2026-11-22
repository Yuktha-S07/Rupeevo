const defaults=[
    {id:1,name:"Salary credit",type:"Income",category:"Income",account:"HDFC Bank •••• 4589",date:"2026-11-22",amount:48500},
    {id:2,name:"Amazon India",type:"Expense",category:"Shopping",account:"ICICI Bank •••• 9214",date:"2026-11-20",amount:2499},
    {id:3,name:"BigBasket",type:"Expense",category:"Food",account:"HDFC Bank •••• 4589",date:"2026-11-21",amount:1840},
    {id:4,name:"Electricity bill",type:"Expense",category:"Bills",account:"ICICI Bank •••• 9214",date:"2026-11-18",amount:2650},
    {id:5,name:"Interest credit",type:"Income",category:"Income",account:"ICICI Bank •••• 9214",date:"2026-11-20",amount:382}
];
let transactions=JSON.parse(localStorage.getItem("rupeevo-transactions")||"null")||defaults;
let filter="All";
const formatCurrency=value=>new Intl.NumberFormat("en-IN",{style:"currency",currency:"INR",maximumFractionDigits:0}).format(value);
const list=document.getElementById("transaction-list");
function showToast(message){const toast=document.getElementById("toast");toast.textContent=message;toast.classList.add("visible");clearTimeout(showToast.timer);showToast.timer=setTimeout(()=>toast.classList.remove("visible"),2600);}
function dateText(date){return new Intl.DateTimeFormat("en-IN",{day:"numeric",month:"short"}).format(new Date(`${date}T12:00:00`));}
function save(){localStorage.setItem("rupeevo-transactions",JSON.stringify(transactions));}
function render(){
    const category=document.getElementById("category-filter").value;
    const search=document.getElementById("transaction-search").value.toLowerCase();
    const visible=transactions.filter(t=>(filter==="All"||t.type===filter)&&(category==="All"||t.category===category)&&(!search||t.name.toLowerCase().includes(search)||t.category.toLowerCase().includes(search)));
    list.innerHTML=visible.map(t=>`
        <div class="transaction-row-full" data-id="${t.id}">
            <div class="transaction-name"><span class="transaction-icon ${t.type==="Expense"?"expense":""}">${t.name[0]}</span><div><strong>${t.name}</strong><span>${t.type}</span></div></div>
            <span>${t.category}</span><span>${t.account}</span><span>${dateText(t.date)}</span><strong class="${t.type==="Income"?"credit":""}">${t.type==="Income"?"+":"-"}${formatCurrency(t.amount)}</strong>
            <button class="icon-button delete-transaction" type="button" aria-label="Delete ${t.name}" title="Delete">×</button>
        </div>`).join("")||'<div class="empty-transactions"><div><strong>No transactions found</strong><span>Try a different filter or add a new transaction.</span></div></div>';
}
document.querySelectorAll(".filter-tabs button").forEach(button=>button.addEventListener("click",()=>{document.querySelectorAll(".filter-tabs button").forEach(b=>b.classList.remove("active"));button.classList.add("active");filter=button.dataset.filter;render();}));
document.getElementById("category-filter").addEventListener("change",render);
document.getElementById("transaction-search").addEventListener("input",render);
const modal=document.getElementById("transaction-modal");
document.getElementById("add-transaction").addEventListener("click",()=>{modal.hidden=false;document.body.style.overflow="hidden";document.getElementById("transaction-name").focus();});
document.querySelectorAll(".modal-close").forEach(button=>button.addEventListener("click",()=>{modal.hidden=true;document.body.style.overflow="";}));
document.getElementById("transaction-form").addEventListener("submit",event=>{
    event.preventDefault();
    const type=document.getElementById("transaction-type").value;
    const transaction={id:Date.now(),name:document.getElementById("transaction-name").value.trim(),type,credit:type==="Income",category:document.getElementById("transaction-category").value,account:document.getElementById("transaction-account").value,date:document.getElementById("transaction-date").value,amount:Number(document.getElementById("transaction-amount").value)};
    if(!transaction.name||transaction.amount<=0){showToast("Please enter a name and valid amount");return;}
    transactions.unshift(transaction);save();render();modal.hidden=true;document.body.style.overflow="";event.target.reset();showToast("Transaction added successfully");
});
list.addEventListener("click",event=>{
    const button=event.target.closest(".delete-transaction");if(!button)return;
    const row=button.closest(".transaction-row-full");const transaction=transactions.find(t=>t.id===Number(row.dataset.id));
    if(confirm(`Delete ${transaction.name}? This action cannot be undone.`)){transactions=transactions.filter(t=>t.id!==transaction.id);save();render();showToast("Transaction deleted");}
});
render();
