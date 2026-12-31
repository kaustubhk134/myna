import axios from 'axios';
import { trackReportRequests } from './reportStatus';
const api = axios.create({
    baseURL: process.env.REACT_APP_BASE_URL
  });

  trackReportRequests(api);

export default api;
