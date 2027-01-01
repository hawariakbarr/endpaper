import { describe, expect, it } from "vitest";
import { resolveDefaultBookDetailView } from "@/lib/book-view";

describe("resolveDefaultBookDetailView", () => {
  it("opens standard books on the Read tab by default (with or without an attached ebook)", () => {
    expect(
      resolveDefaultBookDetailView({
        isPersonalJournal: false,
        isBirthdayEdition: false
      })
    ).toBe("read");

    expect(
      resolveDefaultBookDetailView({
        isPersonalJournal: false,
        isBirthdayEdition: false,
        ebookFormat: "epub"
      })
    ).toBe("read");
  });

  it("keeps Personal Journal on Journal and Birthday Edition on Story by default", () => {
    expect(
      resolveDefaultBookDetailView({
        isPersonalJournal: true,
        isBirthdayEdition: false
      })
    ).toBe("journal");

    expect(
      resolveDefaultBookDetailView({
        isPersonalJournal: false,
        isBirthdayEdition: true
      })
    ).toBe("story");
  });

  it("honors explicit initialView while guarding unsupported views", () => {
    expect(
      resolveDefaultBookDetailView(
        { isPersonalJournal: false, isBirthdayEdition: false },
        { initialView: "journal" }
      )
    ).toBe("journal");

    expect(
      resolveDefaultBookDetailView(
        { isPersonalJournal: false, isBirthdayEdition: false },
        { initialView: "notes", annotationsCount: 0 }
      )
    ).toBe("read");

    expect(
      resolveDefaultBookDetailView(
        { isPersonalJournal: false, isBirthdayEdition: false },
        { initialView: "notes", annotationsCount: 2 }
      )
    ).toBe("notes");

    expect(
      resolveDefaultBookDetailView(
        { isPersonalJournal: true, isBirthdayEdition: false },
        { initialView: "read" }
      )
    ).toBe("journal");
  });
});
