function showToast(message){
    const toast=document.getElementById("toast");
    if(!toast)return;
    toast.textContent=message;
    toast.classList.add("visible");
    clearTimeout(showToast.timer);
    showToast.timer=setTimeout(()=>toast.classList.remove("visible"),2600);
}

const editProfile=document.getElementById("edit-profile");
if(editProfile){
    editProfile.addEventListener("click",()=>{
        document.querySelectorAll("#profile-form input").forEach(input=>input.disabled=false);
        document.getElementById("profile-form-actions").hidden=false;
        editProfile.hidden=true;
        document.getElementById("full-name").focus();
    });
    document.getElementById("cancel-profile").addEventListener("click",()=>{
        document.querySelectorAll("#profile-form input").forEach(input=>input.disabled=true);
        document.getElementById("profile-form-actions").hidden=true;
        editProfile.hidden=false;
    });
    document.getElementById("profile-form").addEventListener("submit",event=>{
        event.preventDefault();
        document.getElementById("display-name").textContent=document.getElementById("full-name").value;
        document.querySelectorAll("#profile-form input").forEach(input=>input.disabled=true);
        document.getElementById("profile-form-actions").hidden=true;
        editProfile.hidden=false;
        showToast("Profile changes saved");
    });
    document.getElementById("profile-picture").addEventListener("change",event=>{
        const file=event.target.files[0];
        if(!file)return;
        const reader=new FileReader();
        reader.onload=()=>{
            document.getElementById("profile-avatar").innerHTML=`<img src="${reader.result}" alt="Profile picture">`;
            showToast("Profile picture updated");
        };
        reader.readAsDataURL(file);
    });
    document.querySelectorAll(".profile-tab[data-panel]").forEach(tab=>{
        tab.addEventListener("click",()=>{
            document.querySelectorAll(".profile-tab").forEach(item=>item.classList.remove("active"));
            tab.classList.add("active");
            document.getElementById("profile-panel").hidden=tab.dataset.panel!=="profile";
            document.getElementById("password-panel").hidden=tab.dataset.panel!=="password";
        });
    });
    const passwordForm=document.getElementById("password-form");
    if(passwordForm){
        passwordForm.addEventListener("submit",event=>{
            event.preventDefault();
            if(document.getElementById("new-password").value!==document.getElementById("confirm-password").value){showToast("New passwords do not match");return;}
            passwordForm.reset();showToast("Password updated");
        });
    }
}

const currencySetting=document.getElementById("currency-setting");
if(currencySetting){
    document.querySelectorAll(".settings-nav a").forEach(link=>{
        link.addEventListener("click",()=>{
            document.querySelectorAll(".settings-nav a").forEach(item=>item.classList.remove("active"));
            link.classList.add("active");
        });
    });
    currencySetting.addEventListener("change",()=>showToast(`Currency changed to ${currencySetting.options[currencySetting.selectedIndex].text}`));
    document.getElementById("date-format").addEventListener("change",()=>showToast("Date format updated"));
    document.querySelectorAll(".threshold-row select").forEach(select=>select.addEventListener("change",()=>showToast("Budget alert threshold updated")));
    document.querySelectorAll(".switch input").forEach(toggle=>toggle.addEventListener("change",()=>showToast(toggle.checked?"Setting enabled":"Setting disabled")));
    document.getElementById("export-data").addEventListener("click",()=>{
        const csv="Section,Value\\nCurrency,INR\\nProfile,Aanya Sharma";
        const blob=new Blob([csv],{type:"text/csv;charset=utf-8"});
        const link=document.createElement("a");
        link.href=URL.createObjectURL(blob);link.download="rupeevo-data.csv";link.click();URL.revokeObjectURL(link.href);
        showToast("Data export downloaded");
    });
    document.getElementById("logout-account").addEventListener("click",()=>showToast("Logout requested"));
    document.getElementById("deactivate-account").addEventListener("click",()=>{if(confirm("Deactivate your Rupeevo account?"))showToast("Account deactivation requested");});
}
