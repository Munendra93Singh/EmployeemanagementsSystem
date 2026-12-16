import { Injectable, PLATFORM_ID, effect, inject, signal } from '@angular/core';
import { isPlatformBrowser } from '@angular/common';
import { Subject } from 'rxjs';
import { AuthService } from './auth.service';
import { WsEvent } from '../models/ems.models';

@Injectable({ providedIn: 'root' })
export class WebSocketService {
  private readonly auth = inject(AuthService);
  private readonly platformId = inject(PLATFORM_ID);
  private readonly isBrowser = isPlatformBrowser(this.platformId);

  private socket: WebSocket | null = null;
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null;

  readonly connectionState = signal<'connected' | 'connecting' | 'disconnected'>('disconnected');
  readonly lastEvent = signal<WsEvent | null>(null);
  readonly events$ = new Subject<WsEvent>();

  constructor() {
    if (this.isBrowser) {
      effect(() => {
        const token = this.auth.token();
        if (token) {
          this.connect(token);
        } else {
          this.disconnect();
        }
      });
    }
  }

  private connect(token: string): void {
    this.disconnect();
    this.connectionState.set('connecting');

    const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    const wsUrl = `${protocol}//${window.location.host}/ws?token=${encodeURIComponent(token)}`;

    const ws = new WebSocket(wsUrl);
    this.socket = ws;

    ws.onopen = () => {
      this.connectionState.set('connected');
    };

    ws.onmessage = (event) => {
      try {
        const parsed = JSON.parse(event.data) as WsEvent;
        this.lastEvent.set(parsed);
        this.events$.next(parsed);
      } catch {
        // Ignore malformed payloads
      }
    };

    ws.onclose = () => {
      this.connectionState.set('disconnected');
      this.socket = null;
      const currentToken = this.auth.token();
      if (currentToken && !this.reconnectTimer) {
        this.reconnectTimer = setTimeout(() => {
          this.reconnectTimer = null;
          if (this.auth.token()) {
            this.connect(this.auth.token()!);
          }
        }, 3000);
      }
    };

    ws.onerror = () => {
      this.connectionState.set('disconnected');
    };
  }

  disconnect(): void {
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    if (this.socket) {
      this.socket.onclose = null;
      this.socket.close();
      this.socket = null;
    }
    this.connectionState.set('disconnected');
  }
}
