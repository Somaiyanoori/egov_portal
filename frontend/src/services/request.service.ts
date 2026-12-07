import { api, type ApiResponse } from "@/lib/api";
import type { RequestModel, RequestStats, PaginationMeta } from "@/types";

export interface ListRequestsParams {
  page?: number;
  limit?: number;
  search?: string;
  status?: string;
  serviceId?: string;
  citizenId?: string;
  departmentId?: string;
  startDate?: string;
  endDate?: string;
  sortBy?: string;
  sortOrder?: "asc" | "desc";
}

export const requestService = {
  list: (params?: ListRequestsParams): Promise<ApiResponse<RequestModel[]>> =>
    api.get<RequestModel[]>(
      "/requests",
      params as Record<string, unknown> | undefined,
    ),

  getById: (id: string): Promise<ApiResponse<RequestModel>> =>
    api.get<RequestModel>(`/requests/${id}`),

  create: (data: FormData): Promise<ApiResponse<RequestModel>> =>
    api.post<RequestModel>("/requests", data),

  process: (
    id: string,
    data: { status: string; rejectionReason?: string },
  ): Promise<ApiResponse<RequestModel>> =>
    api.put<RequestModel>(`/requests/${id}/process`, data),

  cancel: (id: string): Promise<ApiResponse<RequestModel>> =>
    api.put<RequestModel>(`/requests/${id}/cancel`),

  getMyStats: (): Promise<ApiResponse<RequestStats>> =>
    api.get<RequestStats>("/requests/my/stats"),
};

export type { PaginationMeta };
