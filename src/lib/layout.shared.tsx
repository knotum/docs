import type { BaseLayoutProps } from "fumadocs-ui/layouts/shared";
import Image from "next/image";
import { localizedPath, type Locale } from "./product-docs/locale";
import logo from "./logo-icon.png";
import { appName, gitConfig } from "./shared";

export function baseOptions(locale: Locale): BaseLayoutProps {
  return {
    nav: {
      url: localizedPath(locale, "/"),
      title: (
        <span className="flex items-center gap-2.5 font-heading text-xl font-bold tracking-tight">
          <Image
            src={logo}
            alt=""
            loading="eager"
            width={34}
            className="rounded-[10px] shadow-sm"
          />
          {appName}
        </span>
      ),
    },
    githubUrl: `https://github.com/${gitConfig.user}/${gitConfig.repo}`,
  };
}
