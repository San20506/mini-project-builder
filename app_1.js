// Configuration
const CONFIG = {
    GITHUB_CLIENT_ID: 'Ov23livyhSSVaxVQczhY',
    GITHUB_CLIENT_SECRET: '8129edcfd6c290f05821294c7395197df415b2e2',
    GITHUB_SCOPES: 'read:user user:email public_repo',
    GEMINI_API_KEY: 'AIzaSyDtPq9qfOdl2yT_tRC34nmhTCWk34p-ULI'
};

// Authentication Service
class AuthService {
    constructor() {
        this.token = sessionStorage.getItem('mpb_token');
        this.profile = this.loadProfile();
        this.deviceFlowData = null;
        this.pollInterval = null;
    }

    async login() {
        try {
            console.log('🔐 Starting GitHub Device Flow...');
            
            // Step 1: Get device code
            const deviceResponse = await fetch('https://github.com/login/device/code', {
                method: 'POST',
                headers: {
                    'Accept': 'application/json',
                    'Content-Type': 'application/x-www-form-urlencoded',
                },
                body: new URLSearchParams({
                    client_id: CONFIG.GITHUB_CLIENT_ID,
                    scope: CONFIG.GITHUB_SCOPES
                })
            });

            if (!deviceResponse.ok) {
                throw new Error(`Failed to get device code: ${deviceResponse.status}`);
            }

            this.deviceFlowData = await deviceResponse.json();
            console.log('📱 Device code received:', this.deviceFlowData.user_code);

            return this.deviceFlowData;
        } catch (error) {
            console.error('❌ Device flow initiation failed:', error);
            throw error;
        }
    }

    async pollForToken(deviceCode, interval = 5) {
        return new Promise((resolve, reject) => {
            let attempts = 0;
            const maxAttempts = 120; // 10 minutes maximum

            const poll = async () => {
                attempts++;
                
                if (attempts > maxAttempts) {
                    reject(new Error('Authentication timeout'));
                    return;
                }

                try {
                    const response = await fetch('https://github.com/login/oauth/access_token', {
                        method: 'POST',
                        headers: {
                            'Accept': 'application/json',
                            'Content-Type': 'application/x-www-form-urlencoded',
                        },
                        body: new URLSearchParams({
                            client_id: CONFIG.GITHUB_CLIENT_ID,
                            device_code: deviceCode,
                            grant_type: 'urn:ietf:params:oauth:grant-type:device_code'
                        })
                    });

                    const data = await response.json();

                    if (data.access_token) {
                        console.log('🎉 Access token received!');
                        this.token = data.access_token;
                        sessionStorage.setItem('mpb_token', this.token);
                        
                        // Get user profile
                        await this.fetchUserProfile();
                        resolve(data.access_token);
                    } else if (data.error === 'authorization_pending') {
                        console.log('⏳ Waiting for user authorization...');
                        setTimeout(poll, interval * 1000);
                    } else if (data.error === 'slow_down') {
                        console.log('🐌 Slowing down polling...');
                        setTimeout(poll, (interval + 5) * 1000);
                    } else if (data.error === 'expired_token') {
                        reject(new Error('Device code expired. Please try again.'));
                    } else if (data.error === 'access_denied') {
                        reject(new Error('Access denied by user.'));
                    } else {
                        reject(new Error(data.error_description || data.error || 'Unknown error'));
                    }
                } catch (error) {
                    console.error('❌ Polling error:', error);
                    setTimeout(poll, interval * 1000);
                }
            };

            poll();
        });
    }

    async fetchUserProfile() {
        if (!this.token) {
            throw new Error('No access token available');
        }

        try {
            const response = await fetch('https://api.github.com/user', {
                headers: {
                    'Authorization': `Bearer ${this.token}`,
                    'Accept': 'application/vnd.github.v3+json',
                    'User-Agent': 'Mini-Project-Builder'
                }
            });

            if (!response.ok) {
                throw new Error(`Failed to fetch user profile: ${response.status}`);
            }

            const userData = await response.json();
            this.profile = {
                id: userData.id,
                login: userData.login,
                avatar_url: userData.avatar_url,
                email: userData.email,
                name: userData.name || userData.login
            };

            localStorage.setItem('mpb_profile', JSON.stringify(this.profile));
            console.log('👤 User profile loaded:', this.profile.login);
            
            return this.profile;
        } catch (error) {
            console.error('❌ Failed to fetch user profile:', error);
            throw error;
        }
    }

    logout() {
        this.token = null;
        this.profile = null;
        this.deviceFlowData = null;
        
        if (this.pollInterval) {
            clearInterval(this.pollInterval);
            this.pollInterval = null;
        }
        
        sessionStorage.removeItem('mpb_token');
        localStorage.removeItem('mpb_profile');
        
        console.log('👋 User logged out');
    }

    isAuthenticated() {
        return !!(this.token && this.profile);
    }

    loadProfile() {
        const profileData = localStorage.getItem('mpb_profile');
        if (profileData) {
            try {
                return JSON.parse(profileData);
            } catch (e) {
                console.warn('Failed to parse stored profile');
            }
        }
        return null;
    }

    getAuthHeaders() {
        return this.token ? {
            'Authorization': `Bearer ${this.token}`,
            'Accept': 'application/vnd.github.v3+json',
            'User-Agent': 'Mini-Project-Builder'
        } : {};
    }
}

// GitHub API Service
class GitHubAPIService {
    constructor(authService) {
        this.authService = authService;
        this.baseURL = 'https://api.github.com';
    }

    async makeRequest(url, options = {}) {
        const headers = {
            ...this.authService.getAuthHeaders(),
            ...options.headers
        };

        const response = await fetch(url, {
            ...options,
            headers
        });

        if (!response.ok) {
            throw new Error(`GitHub API error: ${response.status}`);
        }

        return response.json();
    }

    async searchRepositories(query, options = {}) {
        const searchParams = new URLSearchParams({
            q: query,
            sort: options.sort || 'stars',
            order: options.order || 'desc',
            per_page: options.per_page || 30,
            page: options.page || 1
        });

        const url = `${this.baseURL}/search/repositories?${searchParams}`;
        return this.makeRequest(url);
    }

    async getRepository(owner, repo) {
        const url = `${this.baseURL}/repos/${owner}/${repo}`;
        return this.makeRequest(url);
    }

    async getRepositoryReadme(owner, repo) {
        try {
            const url = `${this.baseURL}/repos/${owner}/${repo}/readme`;
            const response = await this.makeRequest(url);
            return atob(response.content.replace(/\n/g, ''));
        } catch (error) {
            console.warn('Failed to fetch README:', error);
            return null;
        }
    }

    async getRepositoryContents(owner, repo, path = '') {
        const url = `${this.baseURL}/repos/${owner}/${repo}/contents/${path}`;
        return this.makeRequest(url);
    }
}

// Gemini AI Service
class GeminiService {
    constructor() {
        this.apiKey = CONFIG.GEMINI_API_KEY;
        this.endpoint = 'https://generativelanguage.googleapis.com/v1beta/models/gemini-pro:generateContent';
    }

    async generateLearningPath(repoData, readmeContent, contents) {
        try {
            const prompt = this.buildPrompt(repoData, readmeContent, contents);
            
            const response = await fetch(`${this.endpoint}?key=${this.apiKey}`, {
                method: 'POST',
                headers: {
                    'Content-Type': 'application/json',
                },
                body: JSON.stringify({
                    contents: [{
                        parts: [{
                            text: prompt
                        }]
                    }]
                })
            });

            if (!response.ok) {
                throw new Error(`Gemini API error: ${response.status}`);
            }

            const data = await response.json();
            const generatedText = data.candidates[0].content.parts[0].text;
            
            return this.parseResponse(generatedText);
        } catch (error) {
            console.error('Gemini AI generation failed:', error);
            return this.getFallbackSteps(repoData.full_name);
        }
    }

    buildPrompt(repoData, readmeContent, contents) {
        const language = repoData.language || 'JavaScript';
        const description = repoData.description || 'No description available';
        const fileList = contents.map(file => file.name).join(', ');
        const readmeSnippet = readmeContent ? readmeContent.substring(0, 1000) : 'No README available';

        return `
Create a learning path for a GitHub repository with the following details:

Repository: ${repoData.full_name}
Language: ${language}
Description: ${description}
Files: ${fileList}
README excerpt: ${readmeSnippet}

Generate exactly 3 learning steps, each with 3-5 micro-steps. Each step should have:
- id (step1, step2, step3)
- title
- description
- estimatedTime (in minutes)
- microSteps array with id, title, description, estimatedTime, hint

Format as JSON only, no additional text:

{
  "steps": [
    {
      "id": "step1",
      "title": "Environment Setup",
      "description": "Set up development environment",
      "estimatedTime": 30,
      "microSteps": [
        {
          "id": "1.1",
          "title": "Clone repository",
          "description": "Clone the repository to your local machine",
          "estimatedTime": 5,
          "hint": "Use git clone command",
          "completed": false
        }
      ]
    }
  ]
}
        `;
    }

    parseResponse(text) {
        try {
            const jsonMatch = text.match(/\{[\s\S]*\}/);
            if (jsonMatch) {
                const parsed = JSON.parse(jsonMatch[0]);
                return parsed.steps || this.getFallbackSteps('unknown');
            }
        } catch (error) {
            console.error('Failed to parse Gemini response:', error);
        }
        
        return this.getFallbackSteps('unknown');
    }

    getFallbackSteps(projectRepo) {
        return [
            {
                id: "step1",
                title: "Environment Setup",
                description: "Set up development environment and explore the project",
                estimatedTime: 25,
                microSteps: [
                    {
                        id: "1.1",
                        title: "Clone repository",
                        description: `Clone the ${projectRepo} repository from GitHub`,
                        estimatedTime: 5,
                        completed: false,
                        hint: `Use: git clone https://github.com/${projectRepo}`
                    },
                    {
                        id: "1.2",
                        title: "Install dependencies",
                        description: "Install all required packages and dependencies",
                        estimatedTime: 10,
                        completed: false,
                        hint: "Check package.json, requirements.txt, or README for installation instructions"
                    },
                    {
                        id: "1.3",
                        title: "Explore project structure",
                        description: "Navigate through the project files and understand the structure",
                        estimatedTime: 10,
                        completed: false,
                        hint: "Look for main entry points, source directories, and configuration files"
                    }
                ]
            },
            {
                id: "step2",
                title: "Project Understanding",
                description: "Understand the project functionality and codebase",
                estimatedTime: 30,
                microSteps: [
                    {
                        id: "2.1",
                        title: "Read documentation",
                        description: "Study the project README and documentation",
                        estimatedTime: 15,
                        completed: false,
                        hint: "Focus on the main features, usage examples, and API documentation"
                    },
                    {
                        id: "2.2",
                        title: "Run the application",
                        description: "Start the application and test its basic functionality",
                        estimatedTime: 15,
                        completed: false,
                        hint: "Look for npm start, python main.py, or similar run commands in README"
                    }
                ]
            },
            {
                id: "step3",
                title: "Hands-on Development",
                description: "Get practical experience by working with the codebase",
                estimatedTime: 45,
                microSteps: [
                    {
                        id: "3.1",
                        title: "Make a small modification",
                        description: "Implement a minor feature or fix to get hands-on experience",
                        estimatedTime: 30,
                        completed: false,
                        hint: "Start with something simple like updating text, colors, or adding a small feature"
                    },
                    {
                        id: "3.2",
                        title: "Test your changes",
                        description: "Run tests or manually verify your modifications work correctly",
                        estimatedTime: 15,
                        completed: false,
                        hint: "Look for test commands in package.json or run the application to verify changes"
                    }
                ]
            }
        ];
    }
}

// Router Service
class Router {
    constructor(app) {
        this.app = app;
        this.currentRoute = '/';
        this.setupEventListeners();
    }

    setupEventListeners() {
        window.addEventListener('hashchange', () => this.handleRoute());
        window.addEventListener('popstate', () => this.handleRoute());
    }

    navigate(route) {
        console.log('🧭 Navigating to:', route);
        window.location.hash = route;
    }

    handleRoute() {
        const hash = window.location.hash.slice(1) || '/';
        const [path, search] = hash.split('?');
        
        this.currentRoute = path;
        console.log('🧭 Routing to:', path);

        // Check authentication for protected routes
        if (['/dashboard', '/profile'].includes(path) && !this.app.authService.isAuthenticated()) {
            console.log('🔒 Protected route, redirecting to landing');
            this.navigate('/');
            return;
        }

        // If on landing page and authenticated, redirect to dashboard
        if (path === '/' && this.app.authService.isAuthenticated()) {
            console.log('✅ Authenticated, redirecting to dashboard');
            this.navigate('/dashboard');
            return;
        }

        this.app.showPage(path, search);
    }

    getCurrentRoute() {
        return this.currentRoute;
    }
}

// OAuth Modal Service
class OAuthModal {
    constructor(app) {
        this.app = app;
        this.isVisible = false;
        this.pollTimeout = null;
        this.expirationTimeout = null;
    }

    show() {
        this.isVisible = true;
        document.body.insertAdjacentHTML('beforeend', this.getModalHTML());
        this.bindEvents();
    }

    hide() {
        this.isVisible = false;
        const modal = document.getElementById('oauthModal');
        if (modal) {
            modal.remove();
        }
        this.clearTimeouts();
    }

    clearTimeouts() {
        if (this.pollTimeout) {
            clearTimeout(this.pollTimeout);
            this.pollTimeout = null;
        }
        if (this.expirationTimeout) {
            clearTimeout(this.expirationTimeout);
            this.expirationTimeout = null;
        }
    }

    bindEvents() {
        const modal = document.getElementById('oauthModal');
        const closeBtn = modal.querySelector('.modal-close');
        const copyBtn = modal.querySelector('#copyCodeBtn');
        const openGitHubBtn = modal.querySelector('#openGitHubBtn');

        closeBtn?.addEventListener('click', () => {
            this.hide();
        });

        copyBtn?.addEventListener('click', () => {
            const codeInput = modal.querySelector('#deviceCodeInput');
            if (codeInput) {
                codeInput.select();
                document.execCommand('copy');
                this.app.showToast('Device code copied to clipboard!', 'success');
            }
        });

        openGitHubBtn?.addEventListener('click', () => {
            if (this.app.authService.deviceFlowData) {
                window.open(this.app.authService.deviceFlowData.verification_uri, '_blank');
            }
        });

        // Close on backdrop click
        modal.addEventListener('click', (e) => {
            if (e.target === modal) {
                this.hide();
            }
        });
    }

    updateWithDeviceCode(deviceFlowData) {
        const modal = document.getElementById('oauthModal');
        if (!modal) return;

        const userCodeEl = modal.querySelector('#userCode');
        const verificationUriEl = modal.querySelector('#verificationUri');
        const deviceCodeInput = modal.querySelector('#deviceCodeInput');

        if (userCodeEl) userCodeEl.textContent = deviceFlowData.user_code;
        if (verificationUriEl) verificationUriEl.textContent = deviceFlowData.verification_uri;
        if (deviceCodeInput) deviceCodeInput.value = deviceFlowData.user_code;

        // Start expiration countdown
        this.startExpirationCountdown(deviceFlowData.expires_in);
    }

    startExpirationCountdown(expiresIn) {
        const modal = document.getElementById('oauthModal');
        const timerEl = modal?.querySelector('#expirationTimer');
        
        let timeLeft = expiresIn;
        
        const updateTimer = () => {
            if (timerEl) {
                const minutes = Math.floor(timeLeft / 60);
                const seconds = timeLeft % 60;
                timerEl.textContent = `${minutes}:${seconds.toString().padStart(2, '0')}`;
            }
            
            if (timeLeft <= 0) {
                this.hide();
                this.app.showToast('Authentication expired. Please try again.', 'warning');
                return;
            }
            
            timeLeft--;
            this.expirationTimeout = setTimeout(updateTimer, 1000);
        };
        
        updateTimer();
    }

    showSuccess() {
        const modal = document.getElementById('oauthModal');
        if (!modal) return;

        modal.innerHTML = `
            <div class="modal-content">
                <div class="modal-header">
                    <h3>Authentication Successful!</h3>
                    <button class="modal-close">&times;</button>
                </div>
                <div class="modal-body" style="text-align: center; padding: 40px;">
                    <div style="font-size: 60px; margin-bottom: 20px;">✅</div>
                    <h4>Welcome to Mini Project Builder!</h4>
                    <p>You've successfully connected your GitHub account.</p>
                    <button class="btn btn--primary" id="continueBtn">Continue to Dashboard</button>
                </div>
            </div>
        `;

        const continueBtn = modal.querySelector('#continueBtn');
        continueBtn?.addEventListener('click', () => {
            this.hide();
            this.app.router.navigate('/dashboard');
        });

        setTimeout(() => {
            this.hide();
            this.app.router.navigate('/dashboard');
        }, 3000);
    }

    getModalHTML() {
        return `
            <div id="oauthModal" class="modal">
                <div class="modal-content">
                    <div class="modal-header">
                        <h3>Sign in with GitHub</h3>
                        <button class="modal-close">&times;</button>
                    </div>
                    <div class="modal-body">
                        <div class="oauth-step">
                            <h4>Complete sign-in on GitHub</h4>
                            <p><strong>1.</strong> Visit: <span id="verificationUri">github.com/login/device</span></p>
                            <p><strong>2.</strong> Enter this code:</p>
                            <div class="device-code-display">
                                <input type="text" id="deviceCodeInput" readonly>
                                <button class="btn btn--outline btn--sm" id="copyCodeBtn">Copy</button>
                            </div>
                            <div class="device-code-large">
                                <span id="userCode">Loading...</span>
                            </div>
                            <p class="expiration-timer">Expires in <span id="expirationTimer">15:00</span></p>
                            <button class="btn btn--primary" id="openGitHubBtn">Open GitHub</button>
                        </div>
                    </div>
                </div>
            </div>
        `;
    }
}

// Main Application
class MiniProjectBuilder {
    constructor() {
        this.authService = new AuthService();
        this.githubAPI = new GitHubAPIService(this.authService);
        this.geminiService = new GeminiService();
        this.router = new Router(this);
        this.oauthModal = new OAuthModal(this);
        
        this.projects = [];
        this.currentProject = null;
        this.currentStep = 0;
        this.isSearching = false;
        this.searchTimeout = null;
        
        console.log('🏗️ Mini Project Builder initialized');
    }

    init() {
        console.log('🚀 Initializing application...');
        this.setupEventListeners();
        this.updateUI();
        
        // Handle initial route
        if (window.location.hash) {
            this.router.handleRoute();
        } else {
            // Default to landing page
            this.showPage('/');
        }
        
        console.log('✅ Application ready!');
    }

    setupEventListeners() {
        // Auth buttons
        document.getElementById('githubLoginBtn')?.addEventListener('click', () => this.handleLogin());
        document.getElementById('heroSigninBtn')?.addEventListener('click', () => this.handleLogin());
        document.getElementById('logoutBtn')?.addEventListener('click', () => this.handleLogout());

        // Navigation
        document.querySelectorAll('.nav-link').forEach(link => {
            link.addEventListener('click', (e) => {
                e.preventDefault();
                const route = link.getAttribute('data-route');
                this.router.navigate(route);
            });
        });

        // Logo navigation
        document.querySelector('.header-logo')?.addEventListener('click', (e) => {
            e.preventDefault();
            this.router.navigate('/');
        });

        // Project search
        document.getElementById('projectSearch')?.addEventListener('input', (e) => {
            this.debouncedSearch(e.target.value);
        });

        document.getElementById('clearSearch')?.addEventListener('click', () => {
            document.getElementById('projectSearch').value = '';
            this.searchProjects();
        });

        // Filters
        ['categoryFilter', 'difficultyFilter', 'techFilter'].forEach(id => {
            document.getElementById(id)?.addEventListener('change', () => this.searchProjects());
        });

        document.getElementById('resetFilters')?.addEventListener('click', () => {
            this.resetFilters();
        });

        // Learning controls
        document.getElementById('backToDashboard')?.addEventListener('click', () => {
            this.router.navigate('/dashboard');
        });

        document.getElementById('startLearningBtn')?.addEventListener('click', () => {
            this.startLearning();
        });

        document.getElementById('prevStepBtn')?.addEventListener('click', () => {
            this.previousStep();
        });

        document.getElementById('nextStepBtn')?.addEventListener('click', () => {
            this.nextStep();
        });

        // Celebration close buttons
        document.getElementById('celebrationClose')?.addEventListener('click', () => {
            document.getElementById('celebrationOverlay')?.classList.add('hidden');
        });

        document.getElementById('levelUpClose')?.addEventListener('click', () => {
            document.getElementById('levelUpOverlay')?.classList.add('hidden');
        });
    }

    async handleLogin() {
        try {
            console.log('🔐 Starting GitHub authentication...');
            this.showToast('Starting GitHub authentication...', 'info');
            
            // Show OAuth modal
            this.oauthModal.show();
            
            // Get device code
            const deviceFlowData = await this.authService.login();
            this.oauthModal.updateWithDeviceCode(deviceFlowData);
            
            console.log('📱 Device code ready. Polling for access token...');
            
            // Poll for access token
            await this.authService.pollForToken(
                deviceFlowData.device_code, 
                deviceFlowData.interval
            );
            
            console.log('🎉 Authentication successful!');
            this.oauthModal.showSuccess();
            this.updateUI();
            this.showToast(`Welcome, ${this.authService.profile.login}!`, 'success');
            
        } catch (error) {
            console.error('❌ Authentication failed:', error);
            this.oauthModal.hide();
            this.showToast(`Authentication failed: ${error.message}`, 'error');
        }
    }

    handleLogout() {
        this.authService.logout();
        this.updateUI();
        this.showToast('You have been logged out', 'info');
        this.router.navigate('/');
    }

    updateUI() {
        const isAuthenticated = this.authService.isAuthenticated();
        
        // Update header state
        const loggedOut = document.getElementById('headerLoggedOut');
        const loggedIn = document.getElementById('headerLoggedIn');
        
        if (loggedOut) loggedOut.style.display = isAuthenticated ? 'none' : 'flex';
        if (loggedIn) loggedIn.classList.toggle('hidden', !isAuthenticated);

        if (isAuthenticated && this.authService.profile) {
            // Update user info
            const userAvatar = document.getElementById('userAvatar');
            if (userAvatar && this.authService.profile.avatar_url) {
                userAvatar.innerHTML = `<img src="${this.authService.profile.avatar_url}" alt="${this.authService.profile.login}">`;
            }

            // Update dashboard user name
            const dashboardUserName = document.getElementById('dashboardUserName');
            if (dashboardUserName) {
                dashboardUserName.textContent = this.authService.profile.login || 'Developer';
            }

            // Update profile page
            const profileUserName = document.getElementById('profileUserName');
            const profileUserEmail = document.getElementById('profileUserEmail');
            const profileAvatar = document.getElementById('profileAvatar');
            
            if (profileUserName) {
                profileUserName.textContent = this.authService.profile.name || this.authService.profile.login;
            }
            if (profileUserEmail) {
                profileUserEmail.textContent = this.authService.profile.email || 'No public email';
            }
            if (profileAvatar && this.authService.profile.avatar_url) {
                profileAvatar.innerHTML = `<img src="${this.authService.profile.avatar_url}" alt="${this.authService.profile.login}">`;
            }
        }
    }

    showPage(path, search = '') {
        // Hide all pages
        document.querySelectorAll('.page').forEach(page => {
            page.classList.remove('active');
            page.classList.add('hidden');
        });

        // Show the requested page
        let pageId;
        switch (path) {
            case '/':
                pageId = 'landing-page';
                break;
            case '/dashboard':
                pageId = 'dashboard-page';
                setTimeout(() => this.initializeDashboard(), 100);
                break;
            case '/profile':
                pageId = 'profile-page';
                break;
            case '/learn':
                pageId = 'learning-page';
                const params = new URLSearchParams(search);
                const projectId = params.get('id');
                setTimeout(() => this.initializeLearning(projectId), 100);
                break;
            default:
                pageId = 'landing-page';
        }

        const page = document.getElementById(pageId);
        if (page) {
            page.classList.remove('hidden');
            page.classList.add('active');
            console.log('📄 Showing page:', pageId);
        }

        // Update navigation
        this.updateNavigation(path);
    }

    updateNavigation(currentPath) {
        document.querySelectorAll('.nav-link').forEach(link => {
            const route = link.getAttribute('data-route');
            link.classList.toggle('active', route === currentPath);
        });
    }

    async initializeDashboard() {
        if (this.projects.length === 0) {
            console.log('🔍 Loading projects for dashboard...');
            await this.searchProjects('tutorial');
        }
    }

    debouncedSearch(query) {
        if (this.searchTimeout) {
            clearTimeout(this.searchTimeout);
        }
        
        this.searchTimeout = setTimeout(() => {
            this.searchProjects(query);
        }, 500);
    }

    async searchProjects(query = '') {
        if (this.isSearching) return;

        this.isSearching = true;
        this.showSearchLoading();

        try {
            const searchQuery = query || document.getElementById('projectSearch')?.value || 'tutorial';
            const categoryFilter = document.getElementById('categoryFilter')?.value || '';
            const difficultyFilter = document.getElementById('difficultyFilter')?.value || '';
            const techFilter = document.getElementById('techFilter')?.value || '';

            // Build search query
            let finalQuery = searchQuery;
            if (techFilter) finalQuery += ` language:${techFilter}`;
            if (categoryFilter === 'frontend') finalQuery += ' react vue angular javascript';
            else if (categoryFilter === 'backend') finalQuery += ' api server backend';
            else if (categoryFilter === 'mobile') finalQuery += ' mobile android ios';
            else if (categoryFilter === 'ai-ml') finalQuery += ' machine learning ai ml';

            console.log('🔍 Searching GitHub:', finalQuery);

            const results = await this.githubAPI.searchRepositories(finalQuery, {
                sort: 'stars',
                per_page: 30
            });

            this.projects = this.processSearchResults(results.items || []);
            this.renderProjects();
            this.updateResultsCount();

        } catch (error) {
            console.error('❌ Search failed:', error);
            this.showToast('Search failed. Please try again.', 'error');
            this.showNoResults();
        } finally {
            this.isSearching = false;
            this.hideSearchLoading();
        }
    }

    processSearchResults(repos) {
        return repos.map(repo => ({
            id: `github-${repo.id}`,
            title: this.formatTitle(repo.name),
            description: repo.description || 'No description available',
            difficulty: this.calculateDifficulty(repo),
            category: this.determineCategory(repo),
            techStack: this.extractTechStack(repo),
            estimatedHours: this.estimateHours(repo),
            githubUrl: repo.html_url,
            stars: repo.stargazers_count,
            forks: repo.forks_count,
            language: repo.language,
            owner: repo.owner.login,
            name: repo.name,
            fullName: repo.full_name
        }));
    }

    formatTitle(name) {
        return name.replace(/[-_]/g, ' ').replace(/\b\w/g, l => l.toUpperCase());
    }

    calculateDifficulty(repo) {
        const stars = repo.stargazers_count;
        const topics = repo.topics || [];
        
        if (topics.some(topic => ['beginner', 'tutorial', 'learning'].includes(topic.toLowerCase())) || stars < 500) {
            return 'beginner';
        } else if (stars > 1000) {
            return 'advanced';
        } else {
            return 'intermediate';
        }
    }

    determineCategory(repo) {
        const language = repo.language?.toLowerCase() || '';
        const topics = repo.topics?.map(t => t.toLowerCase()) || [];
        const text = `${repo.name} ${repo.description || ''} ${topics.join(' ')} ${language}`.toLowerCase();

        if (text.includes('react') || text.includes('vue') || text.includes('angular') || 
            ['javascript', 'typescript', 'html', 'css'].includes(language)) {
            return 'frontend';
        } else if (text.includes('api') || text.includes('server') || text.includes('backend') ||
                   ['python', 'java', 'go', 'php', 'ruby'].includes(language)) {
            return 'backend';
        } else if (text.includes('mobile') || text.includes('android') || text.includes('ios') ||
                   ['swift', 'kotlin', 'dart'].includes(language)) {
            return 'mobile';
        } else if (text.includes('machine') || text.includes('ai') || text.includes('ml') ||
                   language === 'python') {
            return 'ai-ml';
        } else {
            return 'fullstack';
        }
    }

    extractTechStack(repo) {
        const techStack = [];
        
        if (repo.language) {
            techStack.push(repo.language);
        }

        const topics = repo.topics || [];
        const techTopics = topics.filter(topic => 
            ['react', 'vue', 'angular', 'node', 'express', 'django', 'flask', 
             'tensorflow', 'pytorch', 'docker'].includes(topic.toLowerCase())
        );

        techStack.push(...techTopics.map(t => t.charAt(0).toUpperCase() + t.slice(1)));

        return [...new Set(techStack)].slice(0, 4);
    }

    estimateHours(repo) {
        const stars = repo.stargazers_count;
        let hours = 6;
        
        if (stars > 1000) hours += 8;
        else if (stars > 100) hours += 4;
        
        return Math.min(20, Math.max(4, hours));
    }

    renderProjects() {
        const container = document.getElementById('projectsGrid');
        if (!container) return;

        container.innerHTML = '';

        this.projects.forEach((project, index) => {
            const card = this.createProjectCard(project);
            setTimeout(() => {
                container.appendChild(card);
            }, index * 50);
        });
    }

    createProjectCard(project) {
        const card = document.createElement('div');
        card.className = 'project-card';
        
        card.innerHTML = `
            <div class="project-card-header">
                <div class="project-meta">
                    <span class="difficulty-badge ${project.difficulty}">${project.difficulty}</span>
                    <span class="project-hours">${project.estimatedHours}h</span>
                    <span class="project-stars">⭐ ${project.stars}</span>
                </div>
                <h3 class="project-title">${project.title}</h3>
                <p class="project-description">${project.description}</p>
                <div class="tech-stack">
                    ${project.techStack.map(tech => `<span class="tech-tag">${tech}</span>`).join('')}
                </div>
                <div class="project-stats">
                    <span class="micro-steps-count">🎯 AI-generated steps</span>
                    <a href="${project.githubUrl}" target="_blank" class="github-link" onclick="event.stopPropagation()">View on GitHub</a>
                </div>
            </div>
        `;
        
        card.addEventListener('click', () => {
            this.router.navigate(`/learn?id=${project.id}`);
        });
        
        return card;
    }

    showSearchLoading() {
        const container = document.getElementById('projectsGrid');
        const apiStatus = document.getElementById('apiStatus');
        
        if (apiStatus) {
            apiStatus.className = 'api-status searching';
            apiStatus.innerHTML = '<span class="api-status-dot"></span>Searching GitHub...';
        }
        
        if (container) {
            container.innerHTML = this.generateSkeletonCards();
        }
    }

    hideSearchLoading() {
        const apiStatus = document.getElementById('apiStatus');
        if (apiStatus) {
            apiStatus.className = 'api-status connected';
            apiStatus.innerHTML = '<span class="api-status-dot"></span>Live Data';
        }
    }

    generateSkeletonCards() {
        const skeletonCard = `
            <div class="project-card skeleton-card">
                <div class="skeleton-line skeleton-title"></div>
                <div class="skeleton-line skeleton-subtitle"></div>
                <div class="skeleton-line"></div>
                <div class="skeleton-line short"></div>
                <div style="display: flex; gap: 8px; margin-top: 16px;">
                    <div class="skeleton-tag"></div>
                    <div class="skeleton-tag"></div>
                    <div class="skeleton-tag"></div>
                </div>
            </div>
        `;
        
        return Array(6).fill(skeletonCard).join('');
    }

    showNoResults() {
        const container = document.getElementById('projectsGrid');
        const noResults = document.getElementById('noResults');
        
        if (container) container.style.display = 'none';
        if (noResults) noResults.classList.remove('hidden');
    }

    updateResultsCount() {
        const resultsCount = document.getElementById('resultsCount');
        if (resultsCount) {
            const count = this.projects.length;
            resultsCount.textContent = `${count} project${count !== 1 ? 's' : ''} found`;
        }
    }

    resetFilters() {
        document.getElementById('projectSearch').value = '';
        document.getElementById('categoryFilter').value = '';
        document.getElementById('difficultyFilter').value = '';
        document.getElementById('techFilter').value = '';
        this.searchProjects();
    }

    async initializeLearning(projectId) {
        const project = this.projects.find(p => p.id === projectId);
        if (!project) {
            this.showToast('Project not found', 'error');
            this.router.navigate('/dashboard');
            return;
        }

        this.currentProject = project;
        this.currentStep = 0;

        // Update UI
        const titleEl = document.getElementById('learningProjectTitle');
        if (titleEl) titleEl.textContent = project.title;

        console.log('📚 Initialized learning for:', project.title);
    }

    async startLearning() {
        if (!this.authService.isAuthenticated()) {
            this.showToast('Please sign in with GitHub to start learning', 'warning');
            return;
        }

        if (!this.currentProject) return;

        this.showGenerationModal();

        try {
            console.log('🤖 Generating learning path with Gemini AI...');
            
            // Simulate progress
            this.updateGenerationProgress(25);
            await this.sleep(1000);

            // Get repository data
            const [owner, repo] = this.currentProject.fullName.split('/');
            const repoData = await this.githubAPI.getRepository(owner, repo);
            
            this.updateGenerationProgress(50);
            await this.sleep(1000);

            // Get README and contents
            const [readmeContent, contents] = await Promise.all([
                this.githubAPI.getRepositoryReadme(owner, repo),
                this.githubAPI.getRepositoryContents(owner, repo)
            ]);

            this.updateGenerationProgress(75);
            await this.sleep(1000);

            // Generate with Gemini
            const steps = await this.geminiService.generateLearningPath(repoData, readmeContent, contents);
            
            this.updateGenerationProgress(100);
            this.markAllGenerationStepsComplete();

            this.currentProject.steps = steps;
            
            setTimeout(() => {
                this.hideGenerationModal();
                this.renderLearningInterface();
                this.showToast('🎯 Learning path ready! Let\'s start coding!', 'success');
            }, 1000);

        } catch (error) {
            console.error('❌ Failed to generate learning path:', error);
            this.hideGenerationModal();
            this.showToast('Failed to generate learning path. Please try again.', 'error');
        }
    }

    sleep(ms) {
        return new Promise(resolve => setTimeout(resolve, ms));
    }

    showGenerationModal() {
        const modal = document.getElementById('generationModal');
        if (modal) {
            modal.classList.remove('hidden');
            this.updateGenerationProgress(0);
            this.resetGenerationSteps();
        }
    }

    hideGenerationModal() {
        const modal = document.getElementById('generationModal');
        if (modal) {
            modal.classList.add('hidden');
        }
    }

    updateGenerationProgress(percentage) {
        const progressFill = document.getElementById('generationProgressFill');
        if (progressFill) {
            progressFill.style.width = `${percentage}%`;
        }
    }

    resetGenerationSteps() {
        for (let i = 1; i <= 4; i++) {
            const step = document.getElementById(`step${i}`);
            if (step) {
                step.classList.remove('completed');
                const status = step.querySelector('.step-status');
                if (status) status.textContent = '⏳';
            }
        }
    }

    markAllGenerationStepsComplete() {
        for (let i = 1; i <= 4; i++) {
            const step = document.getElementById(`step${i}`);
            if (step) {
                step.classList.add('completed');
                const status = step.querySelector('.step-status');
                if (status) status.textContent = '✅';
            }
        }
    }

    renderLearningInterface() {
        // Implementation for learning interface rendering
        console.log('🎨 Rendering learning interface...');
        
        // Hide placeholder, show controls
        const placeholder = document.getElementById('microStepsPlaceholder');
        const startBtn = document.getElementById('startLearningBtn');
        const nextBtn = document.getElementById('nextStepBtn');
        
        if (placeholder) placeholder.classList.add('hidden');
        if (startBtn) startBtn.classList.add('hidden');
        if (nextBtn) nextBtn.classList.remove('hidden');
    }

    previousStep() {
        if (this.currentStep > 0) {
            this.currentStep--;
            this.renderCurrentStep();
        }
    }

    nextStep() {
        if (this.currentProject && this.currentStep < this.currentProject.steps.length - 1) {
            this.currentStep++;
            this.renderCurrentStep();
        } else {
            this.completeProject();
        }
    }

    renderCurrentStep() {
        // Implementation for rendering current step
        console.log('📝 Rendering step:', this.currentStep + 1);
    }

    completeProject() {
        this.showToast('🏆 Project completed! Amazing work!', 'success');
        setTimeout(() => {
            this.router.navigate('/dashboard');
        }, 2000);
    }

    showToast(message, type = 'info') {
        const container = document.getElementById('toastContainer');
        if (!container) return;
        
        const toast = document.createElement('div');
        toast.className = `toast ${type}`;
        toast.textContent = message;
        
        container.appendChild(toast);
        
        setTimeout(() => {
            if (container.contains(toast)) {
                container.removeChild(toast);
            }
        }, 4000);
    }
}

// Initialize the main application
document.addEventListener('DOMContentLoaded', () => {
    console.log('🚀 Initializing Mini Project Builder...');
    window.app = new MiniProjectBuilder();
    window.app.init();
});

// Fallback initialization
if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', () => {
        if (!window.app) {
            console.log('🔄 Fallback initialization');
            window.app = new MiniProjectBuilder();
            window.app.init();
        }
    });
} else {
    if (!window.app) {
        console.log('🔄 Immediate initialization');
        window.app = new MiniProjectBuilder();
        window.app.init();
    }
}