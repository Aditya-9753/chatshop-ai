import api from "./api.service";
import { API_ENDPOINTS } from "../config/api.config";

class CustomerService {
  async getCustomers(params = {}) {
    const queryString = new URLSearchParams(params).toString();
    return await api.get(`${API_ENDPOINTS.CUSTOMERS.LIST}?${queryString}`);
  }

  async getCustomer(id) {
    return await api.get(API_ENDPOINTS.CUSTOMERS.GET(id));
  }

  async createCustomer(data) {
    return await api.post(API_ENDPOINTS.CUSTOMERS.CREATE, data);
  }

  async updateCustomer(id, data) {
    return await api.put(API_ENDPOINTS.CUSTOMERS.UPDATE(id), data);
  }

  async deleteCustomer(id) {
    return await api.delete(API_ENDPOINTS.CUSTOMERS.DELETE(id));
  }

  async blockCustomer(id, isBlocked) {
    return await api.put(API_ENDPOINTS.CUSTOMERS.BLOCK(id), { isBlocked });
  }

  async addTag(id, tag) {
    return await api.post(`${API_ENDPOINTS.CUSTOMERS.GET(id)}/tags`, { tag });
  }

  async removeTag(id, tag) {
    return await api.delete(`${API_ENDPOINTS.CUSTOMERS.GET(id)}/tags`, {
      data: { tag },
    });
  }

  async addInternalNote(id, note) {
    return await api.post(`${API_ENDPOINTS.CUSTOMERS.GET(id)}/notes`, { note });
  }

  async getInternalNotes(id) {
    return await api.get(`${API_ENDPOINTS.CUSTOMERS.GET(id)}/notes`);
  }

  // Prices saved for one customer (paise per unit)
  async getPrices(id) {
    return await api.get(`${API_ENDPOINTS.CUSTOMERS.GET(id)}/prices`);
  }

  async savePrice(id, { productId, unit, price }) {
    return await api.put(`${API_ENDPOINTS.CUSTOMERS.GET(id)}/prices`, { productId, unit, price });
  }

  async deletePrice(id, priceId) {
    return await api.delete(`${API_ENDPOINTS.CUSTOMERS.GET(id)}/prices/${priceId}`);
  }

  async deleteInternalNote(noteId) {
    return await api.delete(`/customers/notes/${noteId}`);
  }
}

export default new CustomerService();
