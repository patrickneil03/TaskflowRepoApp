// ✅ DYNAMICALLY INJECTED BY CODEBUILD PIPELINE VIA TERRAFORM
const TASKHANDLER_API    = "__API_URL__";
const PROFILE_API        = "__PROFILE_API_URL__";
const TOKEN_EXCHANGE_URL = "__TOKEN_EXCHANGE_URL__";
const SESSION_API_URL    = TOKEN_EXCHANGE_URL.replace(/\/token\/?$/, "/session");
const SESSION_REFRESH_URL = TOKEN_EXCHANGE_URL.replace(/\/token\/?$/, "/refresh");
const SESSION_LOGOUT_URL = TOKEN_EXCHANGE_URL.replace(/\/token\/?$/, "/logout");
const REDIRECT_URI       = "__REDIRECT_URI__";
const CLIENT_ID          = "__COGNITO_CLIENT_ID__";
const COGNITO_DOMAIN     = "__CUSTOM_COGNITO_DOMAIN__";
const LOGIN_PAGE         = "index.html";
const OAUTH_STATE_KEY    = "taskflow_oauth_state";

// 🎯 GLOBAL STATE ENGINE: Keeps track of tasks locally for instantaneous UI updates
let tasksState = [];
let selectedDeadline = null;

// Remove tokens saved by earlier versions of this frontend.
try {
  ["authToken", "refreshToken", "idpProvider"].forEach(key => localStorage.removeItem(key));
} catch (error) {
  console.warn("Could not clear legacy authentication storage.");
}

// ==================================================
// 🛠️ URL SAFEGUARD ENGINE: Prevents naked domain 404/CORS errors
// ==================================================
function getCleanTaskUrl(id = null) {
  // If the injected string is just a placeholder, fall back gracefully
  if (TASKHANDLER_API.startsWith('__')) {
    return id ? `/taskhandler/${id}` : '/taskhandler';
  }
  
  // Strip trailing slashes, then ensure it hits the explicit /taskhandler route path
  const baseClean = TASKHANDLER_API.replace(/\/$/, '');
  const correctedBase = baseClean.endsWith('/taskhandler') ? baseClean : `${baseClean}/taskhandler`;
  
  return id ? `${correctedBase}/${id}` : correctedBase;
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
  if (!session.authenticated || !session.user?.username) {
    throw new Error("Session profile is unavailable");
  }

  localStorage.setItem("cognitoUser", JSON.stringify(session.user));
  return session.user;
}

// ==================================================
// Start Hosted UI or federated login with a one-time state value for this tab.
// ==================================================
function startHostedLogin(provider = null) {
  try {
    const randomBytes = new Uint8Array(32);
    window.crypto.getRandomValues(randomBytes);
    const state = Array.from(randomBytes, byte => byte.toString(16).padStart(2, "0")).join("");
    sessionStorage.setItem(OAUTH_STATE_KEY, state);

    const url = new URL(`https://${COGNITO_DOMAIN}/oauth2/authorize`);
    url.searchParams.set("client_id", CLIENT_ID);
    url.searchParams.set("redirect_uri", REDIRECT_URI);
    url.searchParams.set("response_type", "code");
    url.searchParams.set("scope", "openid email profile");
    url.searchParams.set("state", state);
    if (provider) {
      if (!["Google", "Facebook"].includes(provider)) {
        throw new Error("Unsupported sign-in provider");
      }
      url.searchParams.set("identity_provider", provider);
      url.searchParams.set("prompt", "login");
    }

    window.location.assign(url.toString());
  } catch (error) {
    try {
      sessionStorage.removeItem(OAUTH_STATE_KEY);
    } catch (storageError) {
      console.warn("Could not clear incomplete sign-in state.");
    }
    console.error("Could not start a secure sign-in:", error);
    alert("Sign-in could not be started. Please try again.");
  }
}

function federatedLogin(provider /* "Google" or "Facebook" */) {
  startHostedLogin(provider);
}

// ==================================================
// 2) Handle OAuth callback; the backend will establish the session cookie
// ==================================================
async function handleOAuthCallback() {
  const params   = new URLSearchParams(window.location.search);
  const code     = params.get("code");
  const returnedState = params.get("state");
  const authError = params.get("error");
  if (!code && !authError && !returnedState) return;

  let expectedState = null;
  try {
    expectedState = sessionStorage.getItem(OAUTH_STATE_KEY);
    sessionStorage.removeItem(OAUTH_STATE_KEY);
  } catch (error) {
    console.warn("Could not read the sign-in state for this browser tab.");
  }

  // Remove the authorization code and state from browser history before processing them.
  window.history.replaceState({}, "", REDIRECT_URI);

  if (!expectedState || !returnedState || expectedState !== returnedState) {
    console.warn("Rejected OAuth callback because its state did not match.");
    alert("Login could not be verified. Please start sign-in again.");
    setTimeout(() => (window.location.href = LOGIN_PAGE), 3000);
    return;
  }

  if (authError) {
    console.warn("Cognito sign-in did not complete.");
    alert("Sign-in was cancelled or could not be completed.");
    setTimeout(() => (window.location.href = LOGIN_PAGE), 3000);
    return;
  }

  if (!code) return;

  try {
    const resp = await fetch(TOKEN_EXCHANGE_URL, {
      method:  "POST",
      headers: { "Content-Type": "application/json" },
      body:    JSON.stringify({ code }),
      credentials: "include",
    });
    if (!resp.ok) throw new Error("Token exchange failed");

    await loadCurrentSession();
    await fetchTodos();
    await fetchNavbarProfilePicture();
  } catch (err) {
    console.error("OAuth error:", err);
    alert("Login failed; returning to sign-in page…");
    setTimeout(() => (window.location.href = LOGIN_PAGE), 3000);
  }
}

// ==================================================
// Initialize deadline functionality
document.addEventListener('DOMContentLoaded', function() {
    const hostedLoginButton = document.getElementById('hosted-login-button');
    if (hostedLoginButton) {
        hostedLoginButton.addEventListener('click', () => startHostedLogin());
    }

    const deadlineToggle = document.getElementById('deadline-toggle');
    if (deadlineToggle) {
        deadlineToggle.addEventListener('click', toggleDeadlinePicker);
    }
});

function toggleDeadlinePicker() {
    const pickerContainer = document.getElementById('deadline-picker-container');
    const toggleButton = document.getElementById('deadline-toggle');
    
    if (pickerContainer.style.display === 'block' || pickerContainer.style.display === 'flex') {
        pickerContainer.style.display = 'none';
        toggleButton?.setAttribute('aria-expanded', 'false');
    } else {
        pickerContainer.style.display = 'flex'; 
        pickerContainer.style.alignItems = 'center';
        toggleButton?.setAttribute('aria-expanded', 'true');
        
        const now = new Date();
        const localDateTime = new Date(now.getTime() - now.getTimezoneOffset() * 60000).toISOString().slice(0, 16);
        document.getElementById('deadline-input').min = localDateTime;
    }
}

function confirmDeadline() {
    const deadlineInput = document.getElementById('deadline-input');
    
    // ✅ CHANGED: Convert naive local time to true UTC ISO string
    if (deadlineInput && deadlineInput.value) {
        selectedDeadline = new Date(deadlineInput.value).toISOString();
    } else {
        selectedDeadline = null;
    }

    document.getElementById('deadline-picker-container').style.display = 'none';
    
    const deadlineToggle = document.getElementById('deadline-toggle');
    deadlineToggle?.setAttribute('aria-expanded', 'false');
    deadlineToggle.innerHTML = `<i class="far fa-calendar-check" aria-hidden="true"></i><span>Deadline set</span>`;
    deadlineToggle.classList.add('deadline-selected');
    
    setTimeout(() => {
        deadlineToggle.innerHTML = `<i class="far fa-calendar-alt" aria-hidden="true"></i><span>Set deadline</span>`;
        deadlineToggle.classList.remove('deadline-selected');
    }, 2000);
}

function cancelDeadline() {
    selectedDeadline = null;
    document.getElementById('deadline-input').value = '';
    document.getElementById('deadline-picker-container').style.display = 'none';
    document.getElementById('deadline-toggle')?.setAttribute('aria-expanded', 'false');
}

function formatDeadline(isoString) {
    if (!isoString) return '';
    const date = new Date(isoString);
    return date.toLocaleString();
}

function getDeadlineClass(deadline) {
    if (!deadline) return '';
    const now = new Date();
    const dueDate = new Date(deadline);
    const hoursUntilDeadline = (dueDate - now) / (1000 * 60 * 60);
    
    if (hoursUntilDeadline < 0) return 'deadline-urgent';
    if (hoursUntilDeadline < 24) return 'deadline-warning';
    return '';
}

function showInlineDeadlineEditor(taskId) {
  const editor = document.getElementById(`deadline-editor-${taskId}`);
  if (editor) {
    editor.style.display = 'flex';
    
    // ✅ CHANGED: Convert saved UTC deadline back to naive local time so the edit picker populates correctly
    const input = document.getElementById(`deadline-dt-${taskId}`);
    const task = tasksState.find(t => t.taskId === taskId);
    if (input && task && task.deadline) {
      const utcDate = new Date(task.deadline);
      const offset = utcDate.getTimezoneOffset() * 60000;
      input.value = new Date(utcDate.getTime() - offset).toISOString().slice(0, 16);
    }
  }
}

function displayInlineErrorMessage(msg, id) {
  const statusEl = document.getElementById(`todo-status-${id}`);
  if (!statusEl) return;
  statusEl.textContent = msg;
  statusEl.style.color = 'red';
  setTimeout(() => { statusEl.textContent = ''; }, 3000);
}

function hideInlineDeadlineEditor(taskId) {
  const editor = document.getElementById(`deadline-editor-${taskId}`);
  if (editor) editor.style.display = 'none';
}

function confirmUpdatedDeadline(taskId) {
  const input = document.getElementById(`deadline-dt-${taskId}`);
  if (input && input.value) {
    const utcDeadline = new Date(input.value).toISOString();
    updateDeadline(taskId, utcDeadline);
  }
  hideInlineDeadlineEditor(taskId);
}

function cancelUpdatedDeadline(taskId) {
  hideInlineDeadlineEditor(taskId);
}

// 🎯 STATE RENDERING ENGINE: Draws UI out of local memory state arrays instantly
function renderTasksUI() {
    const todoList = document.getElementById('todo-list');
    if (!todoList) return;
    todoList.replaceChildren();

    if (tasksState.length === 0) {
        const emptyMessage = document.createElement('li');
        emptyMessage.className = 'todo-empty-state';
        emptyMessage.textContent = 'Your list is clear. Add a task above to get started.';
        todoList.appendChild(emptyMessage);
        return;
    }

    tasksState.forEach(todo => {
      const li = document.createElement('li');
      li.className = 'todo-item';

      const todoContent = document.createElement('div');
      todoContent.className = 'todo-content';

      const todoTextBlock = document.createElement('div');
      todoTextBlock.className = 'todo-text-block';

      const taskTextInput = document.createElement('input');
      taskTextInput.type = 'text';
      taskTextInput.id = `todo-text-${todo.taskId}`;
      taskTextInput.value = todo.taskText ?? '';
      taskTextInput.setAttribute('aria-label', `Task: ${todo.taskText ?? 'Untitled task'}`);
      todoTextBlock.appendChild(taskTextInput);

      const taskMeta = document.createElement('div');
      taskMeta.className = 'task-meta';

      const taskCreated = document.createElement('span');
      taskCreated.className = 'task-created';
      taskCreated.textContent = todo.createdAt ? `Created: ${todo.createdAt}` : '';
      taskMeta.appendChild(taskCreated);

      const deadlineRow = document.createElement('div');
      deadlineRow.className = 'deadline-row';

      if (todo.deadline) {
        const deadlineLabel = document.createElement('span');
        deadlineLabel.className = `deadline-label ${getDeadlineClass(todo.deadline)}`;

        const clockIcon = document.createElement('i');
        clockIcon.className = 'far fa-clock';
        deadlineLabel.append(clockIcon, document.createTextNode(` Due: ${formatDeadline(todo.deadline)}`));
        deadlineRow.appendChild(deadlineLabel);
      }

      const editDeadlineButton = document.createElement('button');
      editDeadlineButton.type = 'button';
      editDeadlineButton.className = 'btn-icon edit-deadline-btn';
      editDeadlineButton.id = `edit-btn-${todo.taskId}`;
      editDeadlineButton.setAttribute('aria-label', `Edit deadline for ${todo.taskText ?? 'task'}`);
      const editDeadlineIcon = document.createElement('i');
      editDeadlineIcon.className = 'fas fa-edit';
      editDeadlineButton.appendChild(editDeadlineIcon);
      editDeadlineButton.addEventListener('click', () => showInlineDeadlineEditor(todo.taskId));
      deadlineRow.appendChild(editDeadlineButton);
      taskMeta.appendChild(deadlineRow);

      const deadlineEditor = document.createElement('div');
      deadlineEditor.className = 'deadline-editor-container';
      deadlineEditor.id = `deadline-editor-${todo.taskId}`;
      deadlineEditor.style.display = 'none';

      const deadlineInput = document.createElement('input');
      deadlineInput.type = 'datetime-local';
      deadlineInput.className = 'deadline-editor-input';
      deadlineInput.id = `deadline-dt-${todo.taskId}`;
      deadlineInput.value = todo.deadline || '';
      deadlineInput.setAttribute('aria-label', `Deadline for ${todo.taskText ?? 'task'}`);
      deadlineEditor.appendChild(deadlineInput);

      const confirmDeadlineButton = document.createElement('button');
      confirmDeadlineButton.type = 'button';
      confirmDeadlineButton.className = 'deadline-btn deadline-btn-confirm';
      confirmDeadlineButton.id = `confirm-btn-${todo.taskId}`;
      confirmDeadlineButton.textContent = 'OK';
      confirmDeadlineButton.addEventListener('click', () => confirmUpdatedDeadline(todo.taskId));
      deadlineEditor.appendChild(confirmDeadlineButton);

      const cancelDeadlineButton = document.createElement('button');
      cancelDeadlineButton.type = 'button';
      cancelDeadlineButton.className = 'deadline-btn deadline-btn-cancel';
      cancelDeadlineButton.id = `cancel-btn-${todo.taskId}`;
      cancelDeadlineButton.textContent = 'Cancel';
      cancelDeadlineButton.addEventListener('click', () => cancelUpdatedDeadline(todo.taskId));
      deadlineEditor.appendChild(cancelDeadlineButton);
      taskMeta.appendChild(deadlineEditor);

      todoTextBlock.appendChild(taskMeta);
      todoContent.appendChild(todoTextBlock);

      const todoActions = document.createElement('div');
      todoActions.className = 'todo-actions';

      const updateButton = document.createElement('button');
      updateButton.type = 'button';
      updateButton.className = 'btn btn-small btn-update';
      updateButton.setAttribute('aria-label', `Save changes to ${todo.taskText ?? 'task'}`);
      const updateIcon = document.createElement('i');
      updateIcon.className = 'fas fa-edit';
      updateButton.appendChild(updateIcon);
      updateButton.addEventListener('click', () => updateTodo(todo.taskId));
      todoActions.appendChild(updateButton);

      const deleteButton = document.createElement('button');
      deleteButton.type = 'button';
      deleteButton.className = 'btn btn-small btn-delete';
      deleteButton.setAttribute('aria-label', `Delete ${todo.taskText ?? 'task'}`);
      const deleteIcon = document.createElement('i');
      deleteIcon.className = 'fas fa-trash-alt';
      deleteButton.appendChild(deleteIcon);
      deleteButton.addEventListener('click', () => deleteTodo(todo.taskId));
      todoActions.appendChild(deleteButton);
      todoContent.appendChild(todoActions);

      li.appendChild(todoContent);

      const status = document.createElement('div');
      status.className = 'todo-status';
      status.id = `todo-status-${todo.taskId}`;
      status.setAttribute('role', 'status');
      status.setAttribute('aria-live', 'polite');
      li.appendChild(status);

      todoList.appendChild(li);
    });
}

// Get Data from Server
async function fetchTodos() {
  const targetUrl = getCleanTaskUrl(); // 🎯 FIXED VIA SAFEGUARD ENGINE
  
  try {
    const response = await fetchWithSession(targetUrl, {
      method: 'GET',
      headers: {
        'Content-Type': 'application/json'
      },
      credentials: 'include'
    });

    if (response.status === 401 || response.status === 403) {
      localStorage.removeItem("cached_todo_list");
      window.location.href = LOGIN_PAGE;
      return;
    }
    if (!response.ok) throw new Error(`Failed to fetch todos (${response.status})`);

    const todos = await response.json();
    
    tasksState = todos;
    localStorage.setItem("cached_todo_list", JSON.stringify(todos));
    
    renderTasksUI();
  } catch (error) {
    console.error('Error fetching todos:', error);
    displayGlobalErrorMessage(`Error: ${error.message}`);
  }
}

// Function to create a new todo
async function createTodo() {
    const text = document.getElementById('new-todo').value;
    if (!text) {
        displayGlobalErrorMessage('Task text cannot be empty');
        return;
    }

    // 🚀 OPTIMISTIC UI: Form temporary client model element
    const tempId = "temp-" + Date.now();
    const newTodoLocal = {
        taskId: tempId,
        taskText: text,
        createdAt: "Pending synchronization...",
        deadline: selectedDeadline
    };

    tasksState.unshift(newTodoLocal);
    renderTasksUI();

    document.getElementById('new-todo').value = '';
    const savedDeadline = selectedDeadline;
    selectedDeadline = null;
    
    const deadlineToggle = document.getElementById('deadline-toggle');
    if (deadlineToggle) {
        deadlineToggle.innerHTML = `<i class="far fa-calendar-alt"></i> Set Deadline`;
        deadlineToggle.style.backgroundColor = '';
    }

    const targetUrl = getCleanTaskUrl(); // 🎯 FIXED VIA SAFEGUARD ENGINE

    try {
        const todoData = { taskText: text };
        if (savedDeadline) todoData.deadline = savedDeadline;

        const response = await fetchWithSession(targetUrl, {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json'
            },
            credentials: 'include',
            body: JSON.stringify(todoData)
        });

        if (!response.ok) {
            const errorData = await response.json();
            throw new Error(errorData.message || response.statusText);
        }

        const resData = await response.json();
        
        const index = tasksState.findIndex(item => item.taskId === tempId);
        if (index !== -1) {
            tasksState[index].taskId = resData.taskId;
            tasksState[index].createdAt = new Date().toLocaleString([], {hour: '2-digit', minute:'2-digit'});
        }
        localStorage.setItem("cached_todo_list", JSON.stringify(tasksState));
        renderTasksUI();
        
    } catch (error) {
        console.error('Error creating todo:', error);
        tasksState = tasksState.filter(item => item.taskId !== tempId);
        renderTasksUI();
        displayGlobalErrorMessage(`Error syncing task with server: ${error.message}`);
    }
}

// Function for update deadline for tasks
async function updateDeadline(taskId, newDeadline) {
  const targetIndex = tasksState.findIndex(t => t.taskId === taskId);
  let oldDeadline = null;
  if (targetIndex !== -1) {
      oldDeadline = tasksState[targetIndex].deadline;
      tasksState[targetIndex].deadline = newDeadline;
      renderTasksUI();
  }

  const targetUrl = getCleanTaskUrl(taskId); // 🎯 FIXED VIA SAFEGUARD ENGINE

  try {
    const response = await fetchWithSession(targetUrl, {
      method: 'PATCH',
      headers: {
        'Content-Type': 'application/json'
      },
      credentials: 'include',
     body: JSON.stringify({ deadline: newDeadline })
    });

    if (!response.ok) throw new Error(`Failed to update deadline`);
    localStorage.setItem("cached_todo_list", JSON.stringify(tasksState));

  } catch (error) {
    console.error('Error updating deadline:', error);
    if (targetIndex !== -1) {
        tasksState[targetIndex].deadline = oldDeadline;
        renderTasksUI();
    }
    displayGlobalErrorMessage(`Could not update deadline: ${error.message}`);
  }
}

// Function to update an existing todo text string
async function updateTodo(id) {
    const text = document.getElementById(`todo-text-${id}`).value;
    const currentDeadline = selectedDeadline;
    
    const targetIndex = tasksState.findIndex(t => t.taskId === id);
    let oldText = "";
    if (targetIndex !== -1) {
        oldText = tasksState[targetIndex].taskText;
        tasksState[targetIndex].taskText = text;
        if (currentDeadline) tasksState[targetIndex].deadline = currentDeadline;
        renderTasksUI();
    }

    const resetDeadlineUI = () => {
        selectedDeadline = null;
        const deadlineToggle = document.getElementById('deadline-toggle');
        if (deadlineToggle) {
            deadlineToggle.innerHTML = `<i class="far fa-calendar-alt"></i> Set Deadline`;
            deadlineToggle.style.backgroundColor = '';
        }
    };

    const targetUrl = getCleanTaskUrl(id); // 🎯 FIXED VIA SAFEGUARD ENGINE

    try {
        const updateData = { taskText: text };
        if (currentDeadline) updateData.deadline = currentDeadline;

        const response = await fetchWithSession(targetUrl, {
            method: 'PUT',
            headers: {
                'Content-Type': 'application/json'
            },
            credentials: 'include',
            body: JSON.stringify(updateData)
        });
        
        if (!response.ok) throw new Error(`Failed to update todo`);
        
        if (currentDeadline) resetDeadlineUI();
        localStorage.setItem("cached_todo_list", JSON.stringify(tasksState));
        displaySuccessMessage('Task updated successfully!', id);
        
    } catch (error) {
        console.error('Error updating todo:', error);
        if (targetIndex !== -1) {
            tasksState[targetIndex].taskText = oldText;
            renderTasksUI();
        }
        displayInlineErrorMessage(`Error updating todo: ${error.message}`, id);
        if (currentDeadline) resetDeadlineUI();
    }
}

function displaySuccessMessage(msg, id) {
  const statusEl = document.getElementById(`todo-status-${id}`);
  if (!statusEl) return;
  statusEl.textContent = msg;
  statusEl.style.color = 'green';
  setTimeout(() => { statusEl.textContent = ''; }, 3000);
}

function displayGlobalErrorMessage(message) {
    const errorElement = document.getElementById('error-message');
    if (errorElement) {
        errorElement.textContent = message;
        errorElement.style.display = 'block';
        setTimeout(() => { errorElement.style.display = 'none'; }, 5000);
    } else {
        alert(message);
    }
}

// Function to delete a todo
async function deleteTodo(id) {
    const backupTasks = [...tasksState];
    tasksState = tasksState.filter(item => item.taskId !== id);
    renderTasksUI();

    const targetUrl = getCleanTaskUrl(id); // 🎯 FIXED VIA SAFEGUARD ENGINE

    try {
        const response = await fetchWithSession(targetUrl, {
            method: 'DELETE',
            credentials: 'include'
        });
        if (!response.ok) throw new Error(`Failed to delete todo`);
        localStorage.setItem("cached_todo_list", JSON.stringify(tasksState));
    } catch (error) {
        console.error('Error deleting todo:', error);
        tasksState = backupTasks;
        renderTasksUI();
        displayGlobalErrorMessage(`Error deleting todo: ${error.message || 'Unknown error'}`);
    }
}

// Function to handle logout
async function logout() {
    try {
        const response = await fetch(SESSION_LOGOUT_URL, {
            method: 'POST',
            credentials: 'include'
        });
        if (!response.ok) throw new Error(`Session revocation failed (${response.status})`);
    } catch (error) {
        console.error("Session logout request failed:", error);
        alert("Could not securely sign out. Please try again.");
        return;
    }

    localStorage.removeItem("cached_todo_list");
    sessionStorage.clear();
    
    document.cookie.split(';').forEach(cookie => {
        const [name] = cookie.trim().split('=');
        if (name.startsWith('CognitoIdentityServiceProvider') || 
            name.startsWith('amplify-auth') ||
            name.startsWith('XSRF-TOKEN')) {
            document.cookie = `${name}=; expires=Thu, 01 Jan 1970 00:00:00 UTC; path=/; domain=${window.location.hostname};`;
        }
    });

    const logoutUri = "__LOGOUT_URI__";
    window.location.href = `https://${COGNITO_DOMAIN}/logout?client_id=${CLIENT_ID}&logout_uri=${encodeURIComponent(logoutUri)}`;
}

// Window init configurations
window.onload = async () => {
  const path   = window.location.pathname;
  const params = new URLSearchParams(window.location.search);

  if (params.has("code") || params.has("error") || params.has("state")) {
    await handleOAuthCallback();
    return;
  }

  if (path.includes("dashboard.html")) {
    try {
      const localCachedTasks = localStorage.getItem("cached_todo_list");
      if (localCachedTasks) {
          tasksState = JSON.parse(localCachedTasks);
          renderTasksUI();
      }

      await loadCurrentSession();
      await fetchTodos();
      await fetchNavbarProfilePicture();
      return;
    }
    catch (err) {
      console.error("Init error:", err);
      window.location.href = LOGIN_PAGE;
    }
  }
};

async function fetchNavbarProfilePicture() {
    const navPic = document.getElementById("navProfilePic");
    const defaultImage = "images/default-profile.png";
    if (!navPic) return;
    
    try {
        const profileUrl = PROFILE_API.startsWith('__')
            ? '/profileimagetos3'
            : `${PROFILE_API.replace(/\/$/, '').replace(/\/profileimagetos3\/?$/, '')}/profileimagetos3`;
        const response = await fetchWithSession(profileUrl, {
            method: 'GET',
            headers: { Accept: 'application/json' }
        });
        if (!response.ok) throw new Error(`Profile image request failed (${response.status})`);

        const data = await response.json();
        const imageUrl = new URL(data.imageUrl);
        if (imageUrl.protocol !== 'https:') throw new Error('Profile image URL must use HTTPS');
        navPic.onerror = () => {
            navPic.onerror = null;
            navPic.src = defaultImage;
        };
        navPic.src = imageUrl.href;
        
    } catch (error) {
        console.error("Error loading navbar avatar:", error);
        if (navPic) navPic.src = defaultImage;
    }
}
