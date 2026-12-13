import { db, isConfigured, escapeHTML } from "./client.js";
const $ = (id) => document.getElementById(id),
    out = (message) => {
        $("notice").textContent = message;
    };
let orders = [],
    capacity = [],
    gallery = [],
    settings = { default_capacity: 8, min_notice_days: 2 };
function indiaDate() {
    return new Intl.DateTimeFormat("en-CA", {
        timeZone: "Asia/Kolkata",
        year: "numeric",
        month: "2-digit",
        day: "2-digit",
    }).format(new Date());
}
async function authCheck() {
    if (!isConfigured) {
        out("Add config.js with Supabase project URL and publishable key.");
        return;
    }
    const {
        data: { user },
    } = await db.auth.getUser();
    if (!user) {
        $("authPanel").hidden = false;
        $("dashboard").hidden = true;
        return;
    }
    const { data: membership } = await db.from("studio_admins").select("user_id").eq("user_id", user.id).maybeSingle();
    if (!membership) {
        out("This account has not been granted studio admin access.");
        $("authPanel").hidden = false;
        $("dashboard").hidden = true;
        return;
    }
    $("authPanel").hidden = true;
    $("dashboard").hidden = false;
    $("adminEmail").textContent = user.email;
    await reload();
}
async function reload() {
    out("Loading…");
    const results = await Promise.all([
        db.from("cake_orders").select("*").order("created_at", { ascending: false }).limit(200),
        db.from("day_capacity").select("*").order("day", { ascending: true }),
        db.from("studio_settings").select("*").eq("id", true).single(),
        db.from("cake_catalog").select("*").order("sort_order"),
    ]);
    const fail = results.find((r) => r.error);
    if (fail) {
        out(fail.error.message);
        return;
    }
    [orders, capacity, , gallery] = results.map((r) => r.data);
    settings = results[2].data;
    $("defaultCapacity").value = settings.default_capacity;
    $("leadTime").value = settings.min_notice_days;
    $("pending").textContent = orders.filter((o) => o.status === "pending").length;
    $("confirmed").textContent = orders.filter((o) => ["confirmed", "preparing", "ready"].includes(o.status)).length;
    $("completed").textContent = orders.filter((o) => o.status === "completed").length;
    drawOrders();
    drawCapacity();
    drawGallery();
    out("Showing the latest 200 orders.");
}
function drawOrders() {
    const term = $("orderSearch").value.trim().toLowerCase();
    const filter = $("statusFilter").value;
    const body = $("orderRows");
    body.replaceChildren();
    const found = orders.filter(
        (o) =>
            (!filter || o.status === filter) &&
            (!term ||
                [o.order_code, o.customer_name, o.customer_phone, o.cake_name].join(" ").toLowerCase().includes(term))
    );
    for (const o of found) {
        const tr = document.createElement("tr");
        const field = (text) => {
            const td = document.createElement("td");
            td.textContent = text ?? "";
            return td;
        };
        tr.append(
            field(o.order_code),
            field(o.requested_day),
            field(`${o.customer_name} · ${o.customer_phone}`),
            field(`${o.cake_name} / ${o.cake_weight}`),
            field(o.effort_points)
        );
        const status = document.createElement("select");
        for (const s of ["pending", "confirmed", "preparing", "ready", "completed", "cancelled"]) {
            const option = new Option(s[0].toUpperCase() + s.slice(1), s);
            status.add(option);
        }
        status.value = o.status;
        const td = document.createElement("td");
        td.append(status);
        tr.append(td);
        const price = document.createElement("input");
        price.type = "number";
        price.min = "0";
        price.step = ".01";
        price.placeholder = "Quote ₹";
        price.value = o.price_inr ?? "";
        price.style.width = "100px";
        const pt = document.createElement("td");
        pt.append(price);
        tr.append(pt);
        const action = document.createElement("button");
        action.className = "smallbtn";
        action.textContent = "Save";
        action.onclick = async () => {
            action.disabled = true;
            try {
                const patch = { status: status.value, price_inr: price.value === "" ? null : Number(price.value) };
                const { error } = await db.from("cake_orders").update(patch).eq("id", o.id);
                if (error) throw error;
                await reload();
                out(`${o.order_code} updated`);
            } catch (e) {
                out(e.message);
            } finally {
                action.disabled = false;
            }
        };
        const details = document.createElement("button");
        details.className = "smallbtn light";
        details.textContent = "Details";
        details.onclick = () =>
            alert(
                `${o.order_code}\n${o.customer_name} · ${o.customer_phone}\n${o.occasion} / ${o.flavour} / ${o.cake_shape} / ${o.egg_preference}\nMessage: ${o.cake_message}\nNotes: ${o.notes}\nReference: ${o.reference_note}\nFulfilment: ${o.fulfilment}`
            );
        const actions = document.createElement("td");
        actions.append(action, details);
        tr.append(actions);
        body.append(tr);
    }
    if (!found.length) {
        const td = document.createElement("td");
        td.colSpan = 8;
        td.textContent = "No matching requests";
        const tr = document.createElement("tr");
        tr.append(td);
        body.append(tr);
    }
}
function drawCapacity() {
    const wrap = $("capacityList");
    wrap.replaceChildren();
    for (const d of capacity) {
        const row = document.createElement("div");
        row.className = "caprow";
        const txt = document.createElement("span");
        txt.textContent = `${d.day} · ${d.max_points} points · ${d.is_closed ? "Closed" : "Open"}`;
        const remove = document.createElement("button");
        remove.className = "smallbtn light";
        remove.textContent = "Remove override";
        remove.onclick = async () => {
            if (!confirm("Delete this override and restore default capacity?")) return;
            const { error } = await db.from("day_capacity").delete().eq("day", d.day);
            if (error) out(error.message);
            else reload();
        };
        row.append(txt, remove);
        wrap.append(row);
    }
}
function drawGallery() {
    const body = $("galleryRows");
    body.replaceChildren();
    for (const item of gallery) {
        const tr = document.createElement("tr");
        const preview = document.createElement("img");
        preview.src = item.image_url;
        preview.alt = "";
        preview.className = "thumb";
        const imageCol = document.createElement("td");
        imageCol.append(preview);
        tr.append(imageCol);
        for (const value of [item.title, item.category, item.tag, item.is_visible ? "Visible" : "Hidden"]) {
            const td = document.createElement("td");
            td.textContent = value;
            tr.append(td);
        }
        const actions = document.createElement("td");
        const toggle = document.createElement("button");
        toggle.className = "smallbtn";
        toggle.textContent = item.is_visible ? "Hide" : "Show";
        toggle.onclick = async () => {
            const { error } = await db.from("cake_catalog").update({ is_visible: !item.is_visible }).eq("id", item.id);
            if (error) out(error.message);
            else reload();
        };
        const remove = document.createElement("button");
        remove.className = "smallbtn light";
        remove.textContent = "Delete";
        remove.onclick = async () => {
            if (!confirm("Remove this gallery item?")) return;
            const { error } = await db.from("cake_catalog").delete().eq("id", item.id);
            if (error) out(error.message);
            else reload();
        };
        actions.append(toggle, remove);
        tr.append(actions);
        body.append(tr);
    }
}
$("loginForm").addEventListener("submit", async (e) => {
    e.preventDefault();
    out("Signing in…");
    const { error } = await db.auth.signInWithPassword({ email: $("email").value, password: $("password").value });
    if (error) out(error.message);
    else authCheck();
});
$("logout").onclick = async () => {
    await db.auth.signOut();
    $("dashboard").hidden = true;
    $("authPanel").hidden = false;
    out("Signed out");
};
$("refresh").onclick = reload;
$("orderSearch").oninput = drawOrders;
$("statusFilter").onchange = drawOrders;
$("settingsForm").addEventListener("submit", async (e) => {
    e.preventDefault();
    const { error } = await db
        .from("studio_settings")
        .update({
            default_capacity: Number($("defaultCapacity").value),
            min_notice_days: Number($("leadTime").value),
            updated_at: new Date().toISOString(),
        })
        .eq("id", true);
    if (error) out(error.message);
    else {
        out("Default settings updated");
        reload();
    }
});
$("capacityForm").addEventListener("submit", async (e) => {
    e.preventDefault();
    const { error } = await db
        .from("day_capacity")
        .upsert(
            {
                day: $("capacityDate").value,
                max_points: Number($("capacityPoints").value),
                is_closed: $("closed").checked,
                updated_at: new Date().toISOString(),
            },
            { onConflict: "day" }
        );
    if (error) out(error.message);
    else {
        out("Day override saved");
        reload();
    }
});
$("galleryForm").addEventListener("submit", async (e) => {
    e.preventDefault();
    const record = {
        title: $("cakeTitle").value.trim(),
        category: $("cakeCategory").value,
        image_url: $("cakeImage").value.trim(),
        tag: $("cakeTag").value.trim(),
        effort_points: Number($("cakeEffort").value),
    };
    const { error } = await db.from("cake_catalog").insert(record);
    if (error) out(error.message);
    else {
        $("galleryForm").reset();
        out("Gallery cake added");
        reload();
    }
});
authCheck();
