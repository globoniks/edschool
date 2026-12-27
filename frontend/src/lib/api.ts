import axios from 'axios';
import { useAuthStore } from '../store/authStore';
import { parseError, logError } from '../utils/errorHandler';
import { API_BASE_URL } from './platform';

const api = axios.create({
  baseURL: API_BASE_URL,
  headers: {
    'Content-Type': 'application/json',
  },
});

// Add auth token to requests
api.interceptors.request.use((config) => {
  const token = useAuthStore.getState().token;
  if (token) {
    config.headers.Authorization = `Bearer ${token}`;
  }
  return config;
});

// Handle auth errors and improve error messages
api.interceptors.response.use(
  (response) => response,
  (error) => {
    // The session ended: sign out here, and the route guard shows the login page.
    // A wrong password on the login form is also a 401 but is not a session, and a
    // late reply to a request from an earlier session must not end the current one.
    const { token, logout } = useAuthStore.getState();
    if (
      error.response?.status === 401 &&
      token &&
      error.config?.headers?.Authorization === `Bearer ${token}`
    ) {
      logout();
    }

        // Parse and enhance error message using global error handler
    const parsedError = parseError(error);
    error.message = parsedError.message;
    error.code = parsedError.code;
    error.status = parsedError.status;
    
    // Log error for debugging
    logError(error, 'API Request');
    
    return Promise.reject(error);
  }
);

export default api;

