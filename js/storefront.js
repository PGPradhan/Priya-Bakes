import { db, isConfigured, studioConfig, messageForWhatsApp } from "./client.js";
const msg = document.getElementById("integrationStatus");
const toast = (text) => {
    const el = document.getElementById("toast");
    el.textContent = text;
    el.classList.add("show");
    setTimeout(() => el.classList.remove("show"), 5000);
};
const pad = (n) => String(n).padStart(2, "0");
const today = new Date();
today.setHours(0, 0, 0, 0);
let monthOffset = 0,
    selected = "",
    availability = new Map(),
    liveReady = false;
const monthStart = () => new Date(today.getFullYear(), today.getMonth() + monthOffset, 1);
function dateKey(d) {
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}
function showSelected() {
    document.getElementById("dateLabel").textContent = selected
        ? new Date(selected + "T12:00:00").toLocaleDateString("en-IN", {
              day: "numeric",
              month: "long",
              year: "numeric",
          })
        : "No date selected";
    document.getElementById("dateHelp").textContent = selected
        ? "Available for enquiry · subject to confirmation"
        : "Pick a date to continue";
    document.getElementById("requestBtn").disabled = !selected;
}
async function loadMonth() {
    const month = monthStart(),
        key = dateKey(month),
        { data, error } = await db.rpc("get_month_availability", { p_month: key });
    if (error) {
        msg.textContent = "Live calendar is temporarily unavailable. Please contact the bakery directly.";
        document.getElementById("requestBtn").disabled = true;
        document.getElementById("calGrid").innerHTML = "";
        toast(error.message);
        return;
    }
    availability = new Map(data.map((x) => [x.day, x]));
    liveReady = true;
    drawMonth();
}
function drawMonth() {
    const start = monthStart(),
        last = new Date(start.getFullYear(), start.getMonth() + 1, 0);
    document.getElementById("monthTitle").textContent = start.toLocaleDateString("en-IN", {
        month: "long",
        year: "numeric",
    });
    document.getElementById("prevMonth").disabled = monthOffset === 0;
    document.getElementById("nextMonth").disabled = monthOffset >= 11;
    const grid = document.getElementById("calGrid");
    grid.replaceChildren();
    for (const name of ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"]) {
        const h = document.createElement("div");
        h.className = "day-name";
        h.textContent = name;
        grid.append(h);
    }
    for (let i = 0; i < start.getDay(); i++) grid.append(document.createElement("div"));
    for (let n = 1; n <= last.getDate(); n++) {
        const d = new Date(start.getFullYear(), start.getMonth(), n),
            key = dateKey(d),
            row = availability.get(key),
            blocked = !row || row.is_closed || row.remaining <= 0 || d < today;
        const limited = row && !blocked && row.remaining <= Math.max(2, Math.round(row.capacity * 0.25));
        const b = document.createElement("button");
        b.className = `day ${blocked ? "full" : limited ? "limited" : "available"} ${key === selected ? "selected" : ""}`;
        b.disabled = blocked;
        b.setAttribute(
            "aria-label",
            `${key} ${blocked ? "unavailable" : row.remaining + " production points remaining"}`
        );
        b.textContent = n;
        const dot = document.createElement("i");
        b.append(dot);
        b.onclick = () => {
            selected = key;
            drawMonth();
            showSelected();
            document.getElementById("dateHelp").textContent =
                `${row.remaining} production points remain · request not confirmed`;
        };
        grid.append(b);
    }
    showSelected();
}
async function submit() {
    const form = document.getElementById("cakeForm");
    if (!form.reportValidity()) {
        document.getElementById("customize").scrollIntoView({ behavior: "smooth" });
        return;
    }
    if (!selected) {
        toast("Please select an available date");
        document.getElementById("availability").scrollIntoView({ behavior: "smooth" });
        return;
    }
    const val = (id) => document.getElementById(id).value.trim();
    const selectedPref = document.querySelector(".choice.active")?.dataset.pref || "Eggless";
    const p = {
        customer_name: val("customer"),
        customer_phone: val("phone"),
        requested_day: selected,
        cake_name: window.getSelectedCake?.() || "Custom design",
        occasion: val("occasion"),
        flavour: val("flavour"),
        cake_weight: val("weight"),
        cake_shape: val("shape"),
        egg_preference: selectedPref,
        cake_message: val("message"),
        fulfilment: val("delivery"),
        notes: val("notes"),
        reference_note: val("reference") ? "Customer will attach reference in WhatsApp" : "None",
    };
    const btn = document.getElementById("requestBtn");
    btn.disabled = true;
    btn.textContent = "Saving request…";
    try {
        const fresh = await db.rpc("get_month_availability", { p_month: dateKey(monthStart()) });
        if (fresh.error) throw fresh.error;
        const todayRow = fresh.data.find((x) => x.day === selected);
        if (!todayRow || todayRow.is_closed || todayRow.remaining < 1)
            throw Error("This date is no longer available. Please pick another date.");
        const { data, error } = await db.rpc("submit_cake_request", { p });
        if (error) throw error;
        const code = data?.[0]?.order_code;
        if (!code) throw Error("Unable to create your order request");
        const wa = studioConfig.whatsappNumber?.replace(/\D/g, "");
        const text = messageForWhatsApp(p, code);
        document.getElementById("orderReference").textContent = code;
        document.getElementById("orderSuccess").hidden = false;
        const link = document.getElementById("orderWhatsApp");
        link.href = wa && wa.length >= 10 ? `https://wa.me/${wa}?text=${encodeURIComponent(text)}` : "#";
        if (wa && wa.length >= 10) {
            toast("Enquiry saved. Tap “Open WhatsApp” to send it to the baker.");
            link.focus();
        } else {
            link.hidden = true;
            navigator.clipboard?.writeText(text).catch(() => {});
            toast("Enquiry saved. WhatsApp number not configured; copy your reference code.");
        }
        document.getElementById("orderSuccess").scrollIntoView({ behavior: "smooth", block: "center" });
    } catch (e) {
        toast(e.message || "Could not save request");
    } finally {
        btn.textContent = "Request date ↗";
        btn.disabled = !selected;
    }
}
if (isConfigured) {
    msg.textContent = "Live booking requests enabled · Dates based on bakery capacity.";
    window.setCakeCatalog = (entries) => {
        window.updateCakeList?.(entries);
    };
    const { data } = await db
        .from("cake_catalog")
        .select("title,category,tag,image_url")
        .eq("is_visible", true)
        .order("sort_order");
    if (data?.length) {
        window.updateCakeList?.(
            data.map((item) => ({ n: item.title, c: item.category, tag: item.tag, img: item.image_url }))
        );
    }
    document.getElementById("requestBtn").onclick = submit;
    document.getElementById("prevMonth").onclick = () => {
        if (monthOffset > 0) {
            monthOffset--;
            selected = "";
            loadMonth();
        }
    };
    document.getElementById("nextMonth").onclick = () => {
        if (monthOffset < 11) {
            monthOffset++;
            selected = "";
            loadMonth();
        }
    };
    await loadMonth();
} else {
    msg.textContent = "Preview mode · To enable live capacity and order saving, add Supabase settings in config.js.";
}
