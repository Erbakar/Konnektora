import { Body, Controller, Get, HttpCode, Post, Query, Req, UseGuards } from "@nestjs/common";
import { User } from "@prisma/client";
import { CurrentUser } from "../auth/current-user.decorator";
import { OptionalJwtAuthGuard } from "../auth/optional-jwt-auth.guard";
import { DiscoveryFeedQueryDto, DiscoverySearchLogDto, DiscoverySearchQueryDto } from "./discovery.dto";
import { DiscoveryService } from "./discovery.service";

type HeaderRequest = { headers: Record<string, string | string[] | undefined> };
function headerValue(request: HeaderRequest, key: string) {
  const value = request.headers[key];
  const raw = Array.isArray(value) ? value[0] ?? "" : value ?? "";
  try { return decodeURIComponent(raw).trim() || undefined; } catch { return raw.trim() || undefined; }
}

@Controller("discover")
@UseGuards(OptionalJwtAuthGuard)
export class DiscoveryController {
  constructor(private readonly discovery: DiscoveryService) {}
  @Get("feed") feed(@Query() query: DiscoveryFeedQueryDto, @Req() request: HeaderRequest, @CurrentUser() user?: User) {
    const header = (key: string) => headerValue(request, key);
    const localizedQuery = {
      ...query,
      city: query.city || header("x-vercel-ip-city") || header("cf-ipcity"),
      country: query.country || header("x-vercel-ip-country") || header("cf-ipcountry"),
    };
    return this.discovery.feed(user?.id, localizedQuery);
  }
  @Get("search") search(@Query() query: DiscoverySearchQueryDto, @Req() request?: HeaderRequest, @CurrentUser() user?: User) {
    // 28/11 #1-6.6/6.7: üye değilse (ya da ayarlarında şehir/ülke yoksa) istekteki konum kullanılır.
    const header = (key: string) => (request ? headerValue(request, key) : undefined);
    return this.discovery.search(query.q, user?.id, {
      city: query.city || header("x-vercel-ip-city") || header("cf-ipcity"),
      country: query.country || header("x-vercel-ip-country") || header("cf-ipcountry"),
    });
  }
  /** 28/11 #1: "Trend aramalar" — son 6 saatte, ardından son 48 saatte en çok arananlar. */
  @Get("search/trending") trending() { return this.discovery.trendingSearches(); }
  /** 28/11 #1: başlık araması ve arama sayfasındaki aramalar trend için kaydedilir. */
  @Post("search/log") @HttpCode(200) log(@Body() body: DiscoverySearchLogDto, @CurrentUser() user?: User) { return this.discovery.logSearch(body.q, body.source ?? "search_page", user?.id); }
}
