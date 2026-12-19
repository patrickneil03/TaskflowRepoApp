const PROFILE_API     = "__PROFILE_API_URL__";
const clientId        = "__COGNITO_CLIENT_ID__";
const COGNITO_DOMAIN = "__CUSTOM_COGNITO_DOMAIN__";
const SESSION_API_URL = PROFILE_API.replace(/\/profileimagetos3\/?$/, "/session");
const SESSION_REFRESH_URL = PROFILE_API.replace(/\/profileimagetos3\/?$/, "/refresh");
const SESSION_LOGOUT_URL = PROFILE_API.replace(/\/profileimagetos3\/?$/, "/logout");

// Remove tokens saved by earlier versions of this frontend.
try {
    ["authToken", "refreshToken", "idpProvider"].forEach(key => localStorage.removeItem(key));
} catch (error) {
    console.warn("Could not clear legacy authentication storage.");
}

async function refreshSession() {
    return fetch(SESSION_REFRESH_URL, {
        method: "POST",
        credentials: "include"
    });
}

async function fetchWithSession(url, options = {}) {
    const requestOptions = { ...options, credentials: "include" };
    let response = await fetch(url, requestOptions);
    if (response.status !== 401) return response;

    const refreshResponse = await refreshSession();
    if (!refreshResponse.ok) return response;
    return fetch(url, requestOptions);
}

async function loadCurrentSession() {
    const response = await fetchWithSession(SESSION_API_URL, { method: "GET" });
    if (!response.ok) throw new Error("No active session");

    const session = await response.json();
    if (!session.authenticated || !session.user?.username || !session.user?.email) {
        throw new Error("Session profile is unavailable");
    }

    localStorage.setItem("cognitoUser", JSON.stringify(session.user));
    return session.user;
}

// DOM Elements
const profilePic = document.getElementById('profilePic');
const uploadStatus = document.getElementById('uploadStatus');
const fileInput = document.getElementById('fileInput');
const uploadBtn = document.getElementById('uploadBtn');

let selectedFile = null;

// ==============================================================================
// URL routing helper for the profile API.
// ==============================================================================
function getCleanProfileUrl() {
    if (PROFILE_API.startsWith('__')) {
        return '/profileimagetos3';
    }
    const baseClean = PROFILE_API.replace(/\/$/, '');
    return baseClean.endsWith('/profileimagetos3') ? baseClean : `${baseClean}/profileimagetos3`;
}

const showMessage = (message, isError = false) => {
    uploadStatus.style.display = 'block';
    uploadStatus.className = 'status-message show';
    uploadStatus.style.backgroundColor = 'transparent'; 
    uploadStatus.style.color = isError ? 'red' : 'green';
    uploadStatus.textContent = message;

    setTimeout(() => {
        uploadStatus.classList.remove('show');
        setTimeout(() => {
            uploadStatus.textContent = '';
            uploadStatus.style.display = ''; 
        }, 300); 
    }, 3000);
};

function displayImagePreview(file) {
    const reader = new FileReader();
    reader.onload = () => { profilePic.src = reader.result; };
    reader.readAsDataURL(file);
}

async function fetchUserProfile() {
    try {
        const userData = JSON.parse(localStorage.getItem('cognitoUser') || 'null');
        if (!userData?.username || !userData?.email) {
            throw new Error('Profile information is not available in the browser session.');
        }

        document.getElementById("username").textContent = userData.username;
        document.getElementById("email").textContent = userData.email;
    } catch (error) {
        console.error('Profile Error:', error);
        showMessage("Redirecting to login...", true);
        setTimeout(() => { window.location.href = "index.html"; }, 2000);
    }
}

// Updated Upload Handler
async function handleFileUpload(file) {
    try {
        const userData = JSON.parse(localStorage.getItem('cognitoUser') || 'null');
        const username = userData?.username;
        if (!username) {
            showMessage("Profile information is unavailable. Please login again.", true);
            return;
        }
        const requestBody = { username };

        showMessage("Uploading...", false);

        // Resolve the API endpoint for this profile operation.
        const targetUrl = getCleanProfileUrl();

        const response = await fetchWithSession(targetUrl, {
            method: "POST",
            headers: {
                "Content-Type": "application/json"
            },
            credentials: "include",
            body: JSON.stringify(requestBody)
        });

        if (!response.ok) throw new Error(`Could not start profile upload (${response.status})`);
        const data = await response.json();
        if (!data.uploadUrl) {
            showMessage("Failed to get upload URL", true);
            return;
        }

        // Sign the same upload headers that the browser sends to S3.
        const uploadRes = await fetch(data.uploadUrl, {
            method: "PUT",
            headers: { 
                "Content-Type": "image/jpeg",
                "Cache-Control": "max-age=0, must-revalidate, no-cache"
            },
            body: file
        });

        if (!uploadRes.ok) {
            showMessage("Upload to S3 failed", true);
            return;
        }

        showMessage("Profile Picture uploaded successfully!", false);
        
        // Profile image URLs are reissued by the authenticated API after upload.

        await fetchProfilePicture();
    } catch (error) {
        console.error("Upload Error:", error);
        showMessage("Upload failed", true);
    }
}

// Load the profile image through the authenticated API.
async function fetchProfilePicture() {
    const profilePic = document.getElementById("profilePic");
    const navProfilePic = document.getElementById("navProfilePic");
    const defaultImage = "images/default-profile.png";

    try {
        const response = await fetchWithSession(getCleanProfileUrl(), {
            method: "GET",
            headers: { "Accept": "application/json" }
        });
        if (!response.ok) {
            throw new Error(`Could not get profile image URL (${response.status})`);
        }

        const data = await response.json();
        if (typeof data.imageUrl !== "string") {
            throw new Error("Profile image URL is missing");
        }

        const signedUrl = new URL(data.imageUrl);
        if (signedUrl.protocol !== "https:") {
            throw new Error("Profile image URL must use HTTPS");
        }

        [profilePic, navProfilePic].forEach(image => {
            if (!image) return;
            image.onerror = () => {
                image.onerror = null;
                image.src = defaultImage;
            };
            image.src = signedUrl.href;
        });
    } catch (error) {
        console.error("Fetch error:", error);
        if (profilePic) profilePic.src = defaultImage;
        if (navProfilePic) navProfilePic.src = defaultImage;
    }
}

// Logout Handler
document.getElementById("logoutBtn").addEventListener("click", async () => {
    try {
        const response = await fetch(SESSION_LOGOUT_URL, {
            method: "POST",
            credentials: "include"
        });
        if (!response.ok) throw new Error(`Session revocation failed (${response.status})`);
    } catch (error) {
        console.error("Session logout request failed:", error);
        showMessage("Could not securely sign out. Please try again.", true);
        return;
    }

    localStorage.removeItem("cached_todo_list");
    localStorage.removeItem("cognitoUser");
    const logoutUri = "__LOGOUT_URI__";
    window.location.href = `https://${COGNITO_DOMAIN}/logout?client_id=${clientId}&logout_uri=${encodeURIComponent(logoutUri)}`;
});

fileInput.addEventListener("change", async (e) => {
    const file = e.target.files[0];
    if (!file) return;
    if (!file.type.startsWith('image/')) {
        showMessage("Only image files are allowed", true);
        return;
    }
    if (file.size > 5 * 1024 * 1024) {
        showMessage("File size must be less than 5MB", true);
        return;
    }
    selectedFile = file; 
    displayImagePreview(file); 
    uploadBtn.disabled = false;
});

uploadBtn.addEventListener("click", async () => {
    if (!selectedFile) {
        showMessage("Please choose a file first", true);
        return;
    }
    await handleFileUpload(selectedFile);
});

document.addEventListener('DOMContentLoaded', async () => {
    try {
        await loadCurrentSession();
        await fetchUserProfile(); 
        await fetchProfilePicture(); 
    } catch (error) {
        console.error('Initialization error:', error);
        setTimeout(() => window.location.href = "index.html", 2000);
    }
});
