"use client";

import { useEffect, useRef } from "react";

export function useEventListener<K extends keyof WindowEventMap>(
  type: K,
  listener: (ev: WindowEventMap[K]) => void,
  options?: boolean | AddEventListenerOptions
) {
  const savedListener = useRef(listener);
  savedListener.current = listener;

  useEffect(() => {
    const handler = (e: WindowEventMap[K]) => savedListener.current(e);
    window.addEventListener(type, handler, options);
    return () => window.removeEventListener(type, handler, options);
  }, [type, options]);
}

export function useEventListenerRef<K extends keyof WindowEventMap>(
  type: K,
  listener: (ev: WindowEventMap[K]) => void,
  options?: boolean | AddEventListenerOptions
) {
  const listenerRef = useRef(listener);
  listenerRef.current = listener;

  useEffect(() => {
    const handler = (e: WindowEventMap[K]) => listenerRef.current(e);
    window.addEventListener(type, handler, options);
    return () => window.removeEventListener(type, handler, options);
  }, [type, options]);
}

export function useEventListenerElement<T extends HTMLElement>(
  element: React.RefObject<T> | null,
  type: keyof HTMLElementEventMap,
  listener: (ev: HTMLElementEventMap[keyof HTMLElementEventMap]) => void,
  options?: boolean | AddEventListenerOptions
) {
  const listenerRef = useRef(listener);
  listenerRef.current = listener;

  useEffect(() => {
    const el = element?.current;
    if (!el) return;
    const handler = (e: HTMLElementEventMap[keyof HTMLElementEventMap]) => listenerRef.current(e);
    el.addEventListener(type, handler, options);
    return () => el.removeEventListener(type, handler, options);
  }, [element, type, options]);
}