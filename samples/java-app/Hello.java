// Sample Java app. In Phase 4 it calls an AI model through our proxy,
// to show the proxy works for any language. Run with Amazon Corretto 21:
//   java samples/java-app/Hello.java
public class Hello {
    public static void main(String[] args) {
        System.out.println("java sample: hello from " + System.getProperty("java.vendor")
                + " " + System.getProperty("java.version"));
    }
}
