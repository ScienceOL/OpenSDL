import { expect, it } from "vitest";
import { sceneDocument } from "./sceneDocument";
it("keeps executable operators and safely embeds script strings and frame identity", () => {
  const document = sceneDocument(
    'window.value=1<2;window.text="</script>";',
    "",
    "</script>",
  );
  expect(document.match(/<script>/g)).toHaveLength(1);
  expect(document.match(/<\/script>/g)).toHaveLength(1);
  const code = document.slice(
    document.indexOf("<script>") + 8,
    document.lastIndexOf("</script>"),
  );
  const target: Record<string, unknown> = {};
  new Function("window", code)(target);
  expect(target).toEqual({
    __frameId: "</script>",
    value: true,
    text: "</script>",
  });
});
