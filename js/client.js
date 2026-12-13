import { createClient } from "https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2/+esm";
const config = window.CAKE_CONFIG || {};
export const isConfigured = Boolean(
    config.supabaseUrl?.startsWith("https://") &&
        config.supabaseAnonKey &&
        !config.supabaseUrl.includes("YOUR_") &&
        !config.supabaseAnonKey.includes("YOUR_")
);
export const db = isConfigured
    ? createClient(config.supabaseUrl, config.supabaseAnonKey, {
          auth: { persistSession: true, autoRefreshToken: true },
      })
    : null;
export const studioConfig = config;
export function messageForWhatsApp(order, code) {
    const fields = [
        ["Order request", code],
        ["Requested date", order.requested_day],
        ["Name", order.customer_name],
        ["Phone", order.customer_phone],
        ["Cake", order.cake_name],
        ["Occasion", order.occasion],
        ["Flavour", order.flavour],
        ["Size", order.cake_weight],
        ["Shape", order.cake_shape],
        ["Preference", order.egg_preference],
        ["Cake message", order.cake_message || "To be discussed"],
        ["Fulfilment", order.fulfilment],
        ["Reference", order.reference_note || "None"],
        ["Notes", order.notes || "None"],
    ];
    return [
        "Hello! I would like to enquire about a custom cake 🎂",
        "",
        ...fields.map(([k, v]) => `${k}: ${v}`),
        "",
        "Please review and confirm the final price and date. This is NOT a confirmed order.",
    ].join("\n");
}
export const escapeHTML = (value) =>
    String(value ?? "").replace(
        /[&<>"']/g,
        (ch) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[ch]
    );
