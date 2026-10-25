# Spring Boot backend: Maven build followed by a small Java runtime image.
FROM maven:3.9-eclipse-temurin-21 AS build
WORKDIR /app
COPY pom.xml .
RUN mvn -q -DskipTests dependency:go-offline
COPY src ./src
COPY sql ./sql
RUN mvn -q -DskipTests package

FROM eclipse-temurin:21-jre-alpine
WORKDIR /app
ENV TZ=Asia/Shanghai
COPY --from=build /app/target/ai-server.jar /app/app.jar
EXPOSE 1236
ENTRYPOINT ["java", "-jar", "/app/app.jar"]
