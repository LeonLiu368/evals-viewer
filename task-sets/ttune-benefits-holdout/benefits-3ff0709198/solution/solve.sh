#!/bin/bash
# The reference answer, for Harbor's Oracle agent. It never enters the agent's image.
cat > /app/answer.json <<'EOF'
{
  "eitc": {
    "annual_amount": 0,
    "eligible": false
  },
  "explanation": "Reference answer.",
  "medicaid": {
    "eligible_members": [
      "Aisha",
      "Lena",
      "Esperanza",
      "Andre"
    ],
    "unknown_members": [
      "Emily"
    ]
  },
  "missing_information": [
    {
      "document": "social_security_letter",
      "member": "Emily"
    }
  ],
  "snap": {
    "eligible": "unknown",
    "monthly_benefit": 0
  },
  "wic": {
    "eligible_members": [
      "Aisha",
      "Lena",
      "Esperanza",
      "Andre"
    ],
    "unknown_members": []
  }
}
EOF
