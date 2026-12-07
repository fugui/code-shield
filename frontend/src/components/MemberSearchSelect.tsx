import React, { useCallback } from 'react';
import {
  MemberSearchSelect as CommonMemberSearchSelect,
  type MemberSearchSelectProps as CommonMemberSearchSelectProps,
  type User,
  AUTH_TOKEN_KEY,
} from '@code/common';
import { apiUrl } from '../config';

export interface MemberSearchSelectProps
  extends Pick<
    CommonMemberSearchSelectProps,
    | 'value'
    | 'onChange'
    | 'placeholder'
    | 'searchPlaceholder'
    | 'disabled'
    | 'allowClear'
    | 'showQuickMe'
    | 'selectedUserHint'
    | 'size'
    | 'style'
    | 'className'
  > {
  onChange: (userId: number | '', selectedUser?: User) => void;
}

export default function MemberSearchSelect({
  value,
  onChange,
  placeholder,
  searchPlaceholder,
  disabled,
  allowClear,
  showQuickMe,
  selectedUserHint,
  size,
  style,
  className,
}: MemberSearchSelectProps) {
  const authFetch = useCallback((url: string, options: RequestInit = {}) => {
    const token = typeof window !== 'undefined' ? localStorage.getItem(AUTH_TOKEN_KEY) : null;
    const headers: Record<string, string> = {
      ...((options.headers as Record<string, string>) || {}),
    };
    if (token) {
      headers['Authorization'] = `Bearer ${token}`;
    }
    const finalUrl = url.startsWith('/api') ? apiUrl(url) : url;
    return fetch(finalUrl, {
      ...options,
      headers,
    });
  }, []);

  return (
    <CommonMemberSearchSelect
      value={value}
      onChange={onChange}
      placeholder={placeholder}
      searchPlaceholder={searchPlaceholder}
      disabled={disabled}
      allowClear={allowClear}
      showQuickMe={showQuickMe}
      selectedUserHint={selectedUserHint}
      size={size}
      style={style}
      className={className}
      fetchFn={authFetch}
      searchEndpoint="/api/users"
      meEndpoint="/api/me"
    />
  );
}
