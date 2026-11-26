import api from './api.js';

/**
 * Service xử lý các API liên quan đến Vé yêu cầu hỗ trợ (Tickets)
 * Phụ trách bởi: Võ Ngọc Phú (Task 2.5b - Frontend API Service & Validation)
 */

export const ticketService = {
    /**
     * Kiểm tra tính hợp lệ của dữ liệu trước khi gửi lên máy chủ (Client-side Validation)
     * @param {Object} formData
     * @returns {{ isValid: boolean, errors: Object }}
     */
    validateTicketForm(formData) {
        const errors = {};

        if (!formData.customer_name || formData.customer_name.trim().length < 2) {
            errors.customer_name = 'Họ và tên phải có ít nhất 2 ký tự';
        }

        const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
        if (!formData.customer_email || !emailRegex.test(formData.customer_email.trim())) {
            errors.customer_email = 'Email không đúng định dạng';
        }

        if (formData.customer_phone && formData.customer_phone.trim()) {
            const phoneRegex = /^[0-9+\s\-().]{8,15}$/;
            if (!phoneRegex.test(formData.customer_phone.trim())) {
                errors.customer_phone = 'Số điện thoại không hợp lệ (8 - 15 chữ số)';
            }
        }

        if (!formData.subject || formData.subject.trim().length < 5) {
            errors.subject = 'Tiêu đề yêu cầu phải có ít nhất 5 ký tự';
        }

        if (!formData.description || formData.description.trim().length < 10) {
            errors.description = 'Nội dung mô tả chi tiết phải có ít nhất 10 ký tự';
        }

        return {
            isValid: Object.keys(errors).length === 0,
            errors,
        };
    },

    /**
     * Gửi yêu cầu hỗ trợ từ Web Form lên máy chủ (Task 2.1 & 2.5b)
     * Endpoint: POST /api/v1/tickets
     * @param {Object} ticketData
     */
    async createTicket(ticketData) {
        const validation = this.validateTicketForm(ticketData);
        if (!validation.isValid) {
            const firstError = Object.values(validation.errors)[0];
            throw new Error(firstError);
        }

        const payload = {
            customer_name: ticketData.customer_name.trim(),
            customer_email: ticketData.customer_email.trim(),
            customer_phone: ticketData.customer_phone?.trim() || undefined,
            subject: ticketData.subject.trim(),
            description: ticketData.description.trim(),
            channel_type: ticketData.channel_type || 'web',
            priority: ticketData.priority || 'medium',
            attachment_url: ticketData.attachment_url || undefined,
        };

        const response = await api.post('/tickets', payload);
        return response.data || response;
    },

    /**
     * Lấy danh sách vé hỗ trợ có phân trang và bộ lọc (Task 2.2 & 2.6)
     * Endpoint: GET /api/v1/tickets
     * @param {Object} params { page, limit, status, priority, channel_type, search, is_urgent_bumped }
     */
    async getTickets(params = {}, options = {}) {
        const response = await api.get('/tickets', { params, signal: options.signal });
        return response;
    },

    /**
     * Xem chi tiết 1 vé hỗ trợ và toàn bộ tin nhắn trao đổi (Task 2.2)
     * Endpoint: GET /api/v1/tickets/:id
     * @param {string} id Mã vé (TK-1082) hoặc UUID
     */
    async getTicketById(id) {
        if (!id) throw new Error('Mã vé không được để trống');
        const response = await api.get(`/tickets/${encodeURIComponent(id)}`);
        return response.data || response;
    },
    /**
    * Task 4.7 - Phân công Ticket cho Agent.
    * Kết nối API Task 4.2 của Backend.
    * Chỉ Admin/Manager có quyền thực hiện.
    * Tìm Ticket
    * Kiểm tả Agent có phù hợp hay không
    * Lưu người phụ trách vào dtb
     */
    async assignTicket(ticketId, agentId) {
    if (!ticketId || !agentId) {
        throw new Error('Vui lòng chọn Ticket và Agent');
    }
    

    const response = await api.patch(
        `/tickets/${encodeURIComponent(ticketId)}/assign`,
        { agent_id: agentId }
    );

    return response.data || response;
    },
    /**
     * Task 4.7 - Phân công Ticket tự động bằng Round-robin.
     * Gọi API POST /tickets/:id/assign-round-robin
     * Hệ thống tự động chọn Agent tiếp theo theo thứ tự vòng tròn
     * Chỉ Admin/Manager có quyền thực hiện
     */
    async assignTicketAuto(ticketId) {
        if (!ticketId) {
            throw new Error('Vui lòng chọn Ticket');
        }

        const response = await api.post(
            `/tickets/${encodeURIComponent(ticketId)}/assign-round-robin`,
            {}
        );

        return response.data || response;
    },
/**
 * Task 4.7 - Lấy danh sách Agent đang hoạt động.
**/
    async getActiveAgents() {
        const response = await api.get('/tickets/agents');
        return response.data?.data ?? response.data ?? [];
    },

    /**
     * Sprint 5.4 - Gửi phản hồi từ Agent ra kênh thật (Email/Telegram/Web).
     * Endpoint: POST /api/v1/tickets/:id/reply
     * @param {string} ticketId - UUID hoặc mã Ticket (TK-xxxx)
     * @param {string} content - Nội dung phản hồi
     * @param {boolean} isAiDraft - Có phải AI draft không
     */
    async sendReply(ticketId, content, isAiDraft = false) {
        if (!ticketId) throw new Error('Thiếu mã Ticket');
        if (!content?.trim()) throw new Error('Nội dung phản hồi không được để trống');

        const response = await api.post(
            `/tickets/${encodeURIComponent(ticketId)}/reply`,
            {
                content: content.trim(),
                is_ai_draft: isAiDraft,
            }
        );

        return response.data || response;
    },

    /**
     * Sprint 5.1 - Lấy lịch sử hội thoại của Ticket (phân trang).
     * Endpoint: GET /api/v1/tickets/:id/conversation
     * @param {string} ticketId - UUID hoặc mã Ticket
     * @param {number} page - Trang (mặc định 1)
     * @param {number} limit - Số tin nhắn mỗi trang (mặc định 20)
     */
    async getConversation(ticketId, page = 1, limit = 20) {
        if (!ticketId) throw new Error('Thiếu mã Ticket');

        const response = await api.get(
            `/tickets/${encodeURIComponent(ticketId)}/conversation`,
            { params: { page, limit } }
        );

        return response.data?.data ?? response.data ?? null;
    },

    /**
     * Kích hoạt lại AI phân tích cảm xúc & độ khẩn cấp cho Ticket.
     * Endpoint: POST /api/v1/tickets/:id/re-triage
     */
    async reTriage(ticketId) {
        if (!ticketId) throw new Error('Thiếu mã Ticket');
        const response = await api.post(`/tickets/${encodeURIComponent(ticketId)}/re-triage`);
        return response.data || response;
    },
    };
    

export default ticketService;

// AI analysis happens after ticket creation. Refresh the server's ordered list
// while the screen is mounted, keeping the last successful data on errors.
export function watchTickets(params, onUpdate, onError) {
    let disposed = false;
    let timer;
    const controller = new AbortController();
    const refresh = async () => {
        try {
            const response = await ticketService.getTickets(params, { signal: controller.signal });
            const items = response?.data?.data || response?.data?.items ||
                response?.data || response?.items;
            if (!Array.isArray(items)) throw new Error('INVALID_TICKET_RESPONSE');
            if (!disposed) onUpdate(items);
        } catch {
            if (!disposed) onError();
        } finally {
            if (!disposed) timer = setTimeout(refresh, 5000);
        }
    };
    void refresh();
    return () => {
        disposed = true;
        clearTimeout(timer);
        controller.abort();
    };
}
