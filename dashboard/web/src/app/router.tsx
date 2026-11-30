import type { ComponentType } from "react";
import { Navigate, createBrowserRouter, type RouteObject } from "react-router";
import { RootLayout } from "./RootLayout";
import { RouteError } from "./RouteError";

/**
 * Loads a page module on demand. Each page becomes its own chunk, so the initial bundle only carries the shell.
 */
function page(load: () => Promise<{ default: ComponentType }>): Pick<RouteObject, "lazy"> {
  return { lazy: () => load().then(module => ({ Component: module.default })) };
}

/**
 * Data router (needed for useBlocker). The root layout holds the session gate and app shell; pages are lazy.
 */
export const router = createBrowserRouter(
  [
    {
      element: <RootLayout />,
      errorElement: <RouteError />,
      children: [
        { index: true, ...page(() => import("../pages/Overview")) },
        { path: "moderacion", ...page(() => import("../pages/Moderation")) },
        { path: "canales", ...page(() => import("../pages/Channels")) },
        { path: "tickets", ...page(() => import("../pages/Tickets")) },
        { path: "bienvenida", ...page(() => import("../pages/Welcome")) },
        { path: "prefijo", ...page(() => import("../pages/Prefix")) },
        { path: "actividad", ...page(() => import("../pages/Activity")) },
        { path: "login", element: <Navigate to="/" replace /> },
        { path: "no-access", element: <Navigate to="/" replace /> },
        { path: "*", ...page(() => import("../pages/NotFound")) },
      ],
    },
  ]
);
