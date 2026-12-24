import { expect, test } from "bun:test";
import { getEntrypoint } from "./entry";

test("App Runner and API Gateway log groups are named after their service", () => {
  expect(getEntrypoint("/aws/apprunner/orders/8fe1e10304f84fd2/application", "apprunner", "ns")).toBe("orders");
  expect(getEntrypoint("/aws/apprunner/orders/8fe1e10304f84fd2/service", "apprunner", "ns")).toBe("/aws/apprunner/orders/8fe1e10304f84fd2/service");
  expect(getEntrypoint("/aws/vendedlogs/apis/prod-orders-api/default", "apigateway", "ns")).toBe("prod-orders-api");
  expect(getEntrypoint("/aws/vendedlogs/apis/prod-orders-api", "apigateway", "ns")).toBe("/aws/vendedlogs/apis/prod-orders-api");
});
