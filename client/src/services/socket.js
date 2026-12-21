import { io } from "socket.io-client";

const SOCKET_URL = import.meta.env.VITE_API_URL || "";

export const socket = io(SOCKET_URL, {
    transports: ["websocket", "polling"],
    reconnectionAttempts: Infinity,
    reconnectionDelay: 1000,
    reconnectionDelayMax: 5000,
    autoConnect: false,
});

export const connectSocket = (token, name) => {
    socket.auth = name ? { token, name } : { token };
    socket.connect();
};

export const connectGuest = () => {
    socket.auth = { token: 'GUEST' };
    socket.connect();
};
