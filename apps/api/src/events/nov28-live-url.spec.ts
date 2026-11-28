import "reflect-metadata";
import { plainToInstance } from "class-transformer";
import { validate } from "class-validator";
import { CreateEventDto } from "./events.dto";

// 28/11 #30: çevrim içi / hibrit etkinliklerde canlı yayın URL'si opsiyoneldir.
describe("CreateEventDto liveUrl (28/11 #30)", () => {
  const liveUrlErrors = async (liveUrl: unknown) => {
    const dto = plainToInstance(CreateEventDto, { liveUrl });
    const errors = await validate(dto);
    return { dto, errors: errors.filter((error) => error.property === "liveUrl") };
  };

  it("accepts a missing, null or blank live URL and stores blank as null", async () => {
    expect((await liveUrlErrors(undefined)).errors).toHaveLength(0);
    expect((await liveUrlErrors(null)).errors).toHaveLength(0);
    const blank = await liveUrlErrors("   ");
    expect(blank.errors).toHaveLength(0);
    expect(blank.dto.liveUrl).toBeNull();
  });

  it("still rejects an invalid live URL", async () => {
    expect((await liveUrlErrors("not a url")).errors).toHaveLength(1);
    const valid = await liveUrlErrors(" https://live.example.com/room ");
    expect(valid.errors).toHaveLength(0);
    expect(valid.dto.liveUrl).toBe("https://live.example.com/room");
  });
});
