import type { MetadataRoute } from "next";

const APP_URL = (
  process.env.NEXT_PUBLIC_APP_URL || "https://mysterious-terminal.vercel.app"
).replace(/\/$/, "");

export default function sitemap(): MetadataRoute.Sitemap {
  const lastModified = new Date();

  return [
    {
      url: `${APP_URL}/`,
      lastModified,
      changeFrequency: "weekly",
      priority: 1.0,
      alternates: {
        languages: {
          fr: `${APP_URL}/`,
          en: `${APP_URL}/`,
          "x-default": `${APP_URL}/`,
        },
      },
    },
    {
      url: `${APP_URL}/terminal`,
      lastModified,
      changeFrequency: "weekly",
      priority: 0.9,
      alternates: {
        languages: {
          fr: `${APP_URL}/terminal`,
          en: `${APP_URL}/terminal`,
          "x-default": `${APP_URL}/terminal`,
        },
      },
    },
  ];
}
