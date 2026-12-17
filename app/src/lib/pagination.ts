// Pagination helpers for API routes.
// Provides consistent skip/take handling with sane defaults and caps.

export interface PaginationInput {
  page?: number;
  pageSize?: number;
  skip?: number;
  take?: number;
}

export interface PaginationResult {
  page: number;
  pageSize: number;
  skip: number;
  take: number;
  total: number;
  totalPages: number;
  hasNext: boolean;
  hasPrev: boolean;
}

const DEFAULT_PAGE = 1;
const DEFAULT_PAGE_SIZE = 20;
const MAX_PAGE_SIZE = 100;

export function parsePagination(input: PaginationInput = {}): { skip: number; take: number; page: number; pageSize: number } {
  const page = Math.max(1, Number(input.page ?? input.skip ? Math.floor(Number(input.skip) / Number(input.pageSize ?? DEFAULT_PAGE_SIZE)) + 1 : DEFAULT_PAGE));
  const pageSize = Math.min(
    MAX_PAGE_SIZE,
    Math.max(1, Number(input.pageSize ?? input.take ?? DEFAULT_PAGE_SIZE))
  );
  const skip = input.skip != null ? Math.max(0, Number(input.skip)) : (page - 1) * pageSize;
  const take = input.take != null ? Math.min(MAX_PAGE_SIZE, Math.max(0, Number(input.take))) : pageSize;
  return { skip, take, page, pageSize };
}

export function buildPaginationResult(
  total: number,
  { skip, take, page, pageSize }: { skip: number; take: number; page: number; pageSize: number }
): PaginationResult {
  const totalPages = Math.ceil(total / take) || 1;
  return {
    page,
    pageSize,
    skip,
    take,
    total,
    totalPages,
    hasNext: page < totalPages,
    hasPrev: page > 1,
  };
}
