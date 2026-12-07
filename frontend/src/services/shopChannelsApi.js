import api from "./api.js";

export const shopChannelsApi = {
  async getChannels() {
    const response = await api.get("/integrations/channels");
    const payload = response?.data ?? response;
    const channels = Array.isArray(payload)
      ? payload
      : payload?.channels;

    if (!Array.isArray(channels)) {
      throw new Error("API kênh trả về dữ liệu không hợp lệ.");
    }
    return channels;
  },

  async upsertChannel(data) {
    const response = await api.put("/integrations/channels", data);
    const payload = response?.data ?? response;
    return payload?.channel ?? payload;
  },
};

export default shopChannelsApi;
