/** Whether a file matches an `accept` string: MIME types, "image/*" and extensions. Empty accepts all. */
export const accepts = (file: File, accept?: string) =>
    !accept ||
    accept.split(",").some((raw) => {
        const rule = raw.trim().toLowerCase();
        const type = file.type.toLowerCase();
        if (rule.startsWith(".")) return file.name.toLowerCase().endsWith(rule);
        if (rule.endsWith("/*")) return type.startsWith(rule.slice(0, -1));
        return rule !== "" && type === rule;
    });
