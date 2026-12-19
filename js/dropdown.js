document.addEventListener("DOMContentLoaded", () => {
    const dropdownToggle = document.getElementById("dropdown-toggle");
    const dropdownMenu = document.getElementById("dropdown-menu");
    
    if (dropdownToggle && dropdownMenu) {
        dropdownToggle.addEventListener("click", (e) => {
            e.stopPropagation();
            const isOpen = dropdownMenu.classList.toggle("show");
            dropdownToggle.setAttribute("aria-expanded", String(isOpen));
        });
        
        document.addEventListener("click", (e) => {
            if (!e.target.closest(".dropdown")) {
                dropdownMenu.classList.remove("show");
                dropdownToggle.setAttribute("aria-expanded", "false");
            }
        });

        document.addEventListener("keydown", (e) => {
            if (e.key === "Escape" && dropdownMenu.classList.contains("show")) {
                dropdownMenu.classList.remove("show");
                dropdownToggle.setAttribute("aria-expanded", "false");
                dropdownToggle.focus();
            }
        });
    }
});
